package mail

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/netip"
	"strings"
	"sync/atomic"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
	"github.com/emersion/go-sasl"
	"github.com/emersion/go-smtp"
	"golang.org/x/net/proxy"
)

const dialTimeout = 20 * time.Second

// dial opens a connection, through the SOCKS proxy from the settings when there is one.
func dial(ctx context.Context, s *Server) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, dialTimeout)
	defer cancel()
	if onServer.Load() {
		return dialOutside(ctx, s)
	}
	return proxy.Dial(ctx, "tcp", s.addr())
}

// onServer is set on an always-on Atrium. The address of a mail server is something that a person
// filled in, and there it may not lead into the network of the server.
var onServer atomic.Bool

var errInside = invalid("An always-on Atrium only reaches mail servers on the internet, over an encrypted connection. This mailbox can only be on your computer")

func (s *Server) outside() bool {
	if s == nil || s.Security != SecurityTLS && s.Security != SecuritySTARTTLS {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(s.Host), ".")
	if ip, err := netip.ParseAddr(host); err == nil {
		return allowedPeer(ip)
	}
	return allowedPeer(netip.IPv6Loopback()) || !insideName(host) && !oddNumber.MatchString(host) // the first is a test
}

func dialOutside(ctx context.Context, s *Server) (net.Conn, error) {
	if !s.outside() {
		return nil, errInside
	}
	if viaProxy() {
		return proxy.Dial(ctx, "tcp", s.addr())
	}
	conn, err := outsideDialer().DialContext(ctx, "tcp", s.addr())
	if IsPrivate(err) {
		return nil, errInside
	}
	return conn, err
}

func tlsConfig(s *Server, protocol string) *tls.Config {
	return &tls.Config{ServerName: s.Host, NextProtos: []string{protocol}, MinVersion: tls.VersionTLS12, RootCAs: testRoots}
}

// secure does the TLS handshake with a deadline, so a silent server cannot hold it up.
func secure(ctx context.Context, conn net.Conn, s *Server, protocol string) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, dialTimeout)
	defer cancel()
	c := tls.Client(conn, tlsConfig(s, protocol))
	if err := c.HandshakeContext(ctx); err != nil {
		_ = conn.Close()
		return nil, err
	}
	return c, nil
}

// guarded runs fn and closes the connection when it takes too long; the libraries have no context.
func guarded(ctx context.Context, limit time.Duration, stop func() error, fn func() error) error {
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	halt := context.AfterFunc(ctx, func() { _ = stop() })
	err := fn()
	if !halt() && err != nil {
		return errors.Join(ctx.Err(), err)
	}
	return err
}

func dialIMAP(ctx context.Context, m *Mailbox, password string, options *imapclient.Options) (*imapclient.Client, error) {
	conn, err := dial(ctx, m.IMAP)
	if err != nil {
		return nil, err
	}
	var c *imapclient.Client
	err = guarded(ctx, 2*dialTimeout, conn.Close, func() error {
		switch m.IMAP.Security {
		case SecurityTLS:
			sc, err := secure(ctx, conn, m.IMAP, "imap")
			if err != nil {
				return err
			}
			c = imapclient.New(sc, options)
		case SecuritySTARTTLS:
			o := *options
			o.TLSConfig = tlsConfig(m.IMAP, "imap")
			if c, err = imapclient.NewStartTLS(conn, &o); err != nil {
				return err
			}
		default:
			c = imapclient.New(conn, options)
		}
		if err := c.WaitGreeting(); err != nil {
			return err
		}
		if m.Provider == ProviderMicrosoft {
			return refusedLogin(c.Authenticate(xoauth2{m.Username, password}))
		}
		return login(c, m.Username, password)
	})
	if err != nil {
		if c != nil {
			_ = c.Close()
		}
		_ = conn.Close()
		return nil, err
	}
	return c, nil
}

func login(c *imapclient.Client, username, password string) error {
	var err error
	caps := c.Caps()
	if caps.Has(imap.CapLoginDisabled) && !caps.Has(imap.AuthCap(sasl.Plain)) {
		// Sending the password anyway would only show it to whoever listens.
		return errors.New("the mail server only takes a password over an encrypted connection; choose TLS or STARTTLS")
	}
	if caps.Has(imap.AuthCap(sasl.Plain)) {
		err = c.Authenticate(sasl.NewPlainClient("", username, password))
	} else {
		err = c.Login(username, password).Wait()
	}
	return refusedLogin(err)
}

// refusedLogin tells a wrong password from a server that has a problem.
func refusedLogin(err error) error {
	var refused *imap.Error
	if errors.As(err, &refused) {
		// A server that is busy or being repaired says so with another code: that is no wrong password.
		switch refused.Code {
		case imap.ResponseCodeUnavailable, imap.ResponseCodeServerBug, imap.ResponseCodeLimit, imap.ResponseCodeInUse, imap.ResponseCodeContactAdmin, imap.ResponseCodePrivacyRequired:
			return err
		}
		return ErrPassword
	}
	return err
}

// otherWay is the other usual port for sending at the same server, just as well encrypted. Many hosting
// companies block port 465 on their servers, and some networks block 587.
func (s *Server) otherWay() *Server {
	switch {
	case s.Port == 465 && s.Security == SecurityTLS:
		return &Server{s.Host, 587, SecuritySTARTTLS}
	case s.Port == 587 && s.Security == SecuritySTARTTLS:
		return &Server{s.Host, 465, SecurityTLS}
	}
	return nil
}

// otherWayAfter is how long the port of the mailbox may stay silent before the other one is tried too.
const otherWayAfter = 3 * time.Second

// dialSending connects to the server for sending, and says over which port. When none answers, the
// error is that of the port of the mailbox.
func dialSending(ctx context.Context, s *Server) (net.Conn, *Server, error) {
	other := s.otherWay()
	if other == nil {
		conn, err := dial(ctx, s)
		return conn, s, err
	}
	type try struct {
		conn net.Conn
		at   *Server
		err  error
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	tries := make(chan try, 2)
	start := func(at *Server) {
		go func() {
			conn, err := dial(ctx, at)
			tries <- try{conn, at, err}
		}()
	}
	start(s)
	busy, both := 1, false
	wait := time.NewTimer(otherWayAfter)
	defer wait.Stop()
	var failed error
	for {
		select {
		case <-wait.C:
		case got := <-tries:
			busy--
			if got.err == nil {
				if busy > 0 {
					go func() { // the slower one can still connect
						if late := <-tries; late.err == nil {
							_ = late.conn.Close()
						}
					}()
				}
				return got.conn, got.at, nil
			}
			if got.at == s {
				failed = got.err
			}
		}
		if !both {
			both = true
			busy++
			start(other)
		} else if busy == 0 {
			return nil, nil, failed
		}
	}
}

func dialSMTP(ctx context.Context, m *Mailbox, password string) (*smtp.Client, error) {
	conn, at, err := dialSending(ctx, m.SMTP)
	if err != nil {
		return nil, err
	}
	var c *smtp.Client
	err = guarded(ctx, 2*dialTimeout, conn.Close, func() error {
		switch at.Security {
		case SecurityTLS:
			sc, err := secure(ctx, conn, at, "smtp")
			if err != nil {
				return err
			}
			c = smtp.NewClient(sc)
		case SecuritySTARTTLS:
			if c, err = smtp.NewClientStartTLS(conn, tlsConfig(at, "smtp")); err != nil {
				return err
			}
		default:
			c = smtp.NewClient(conn)
		}
		if m.Provider == ProviderMicrosoft {
			err := c.Auth(xoauth2{m.Username, password})
			var refused *smtp.SMTPError
			if errors.As(err, &refused) && refused.Code >= 500 {
				return ErrPassword
			}
			return err
		}
		if ok, _ := c.Extension("AUTH"); !ok {
			if at.Security == SecurityNone {
				return nil // a relay on this computer
			}
			return errors.New("the mail server for sending does not let anyone sign in there")
		}
		auth := sasl.NewPlainClient("", m.Username, password)
		if !c.SupportsAuth(sasl.Plain) && c.SupportsAuth(sasl.Login) {
			auth = sasl.NewLoginClient(m.Username, password)
		}
		err := c.Auth(auth)
		var refused *smtp.SMTPError
		if errors.As(err, &refused) && refused.Code >= 500 {
			return ErrPassword
		}
		return err
	})
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	return c, nil
}
