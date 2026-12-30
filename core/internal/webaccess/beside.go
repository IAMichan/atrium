package webaccess

import (
	gosync "sync"

	"github.com/IAMichan/atrium/core/internal/sync"
)

// Beside has a Client for each computer whose chats show beside those that the app shows already
// (sync.Engine.Beside). One that is taken away closes by itself, as Client.wanted then says no.
type Beside struct {
	from *Client
	mu   gosync.Mutex
	by   map[string]*Client
}

func NewBeside(from *Client) *Beside { return &Beside{from: from, by: map[string]*Client{}} }

func (b *Beside) At(id string) *Client {
	b.mu.Lock()
	defer b.mu.Unlock()
	c := b.by[id]
	if c == nil {
		engine := b.from.Engine
		c = &Client{Log: b.from.Log, Engine: engine, Quiet: b.from.Quiet, target: func() *sync.Follow {
			for _, f := range engine.Beside() {
				if f.ID == id {
					return &f
				}
			}
			return nil
		}}
		b.by[id] = c
	}
	return c
}
