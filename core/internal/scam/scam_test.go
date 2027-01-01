package scam

import (
	"net/url"
	"strings"
	"testing"
)

func kinds(list []Warning) string {
	var out []string
	for _, w := range list {
		out = append(out, w.Kind)
		if len(w.Text) < 20 || strings.Contains(w.Text, "%!") {
			out = append(out, "bad text: "+w.Text)
		}
	}
	return strings.Join(out, " ")
}

func TestWords(t *testing.T) {
	t.Parallel()
	for text, want := range map[string]string{
		"Hoi, ik heb per ongeluk een sms met een code naar jou gestuurd. Kun je me die code even doorsturen?": "code",
		"Hey! Can you send me the 6-digit code you just got on WhatsApp?":                                     "code",
		"Schick mir bitte den Code, den du per SMS bekommen hast":                                             "code",
		"Envoie-moi le code que tu as reçu par SMS":                                                           "code",
		"Mándame el código, por favor. Envíame el código que te llegó por SMS":                                "code",
		"Stuur mij uw pincode en wachtwoord zodat wij uw rekening kunnen controleren":                         "secret",
		"Hoi mam, mijn telefoon is kapot. Dit is mijn nieuwe nummer, wil je me een appje sturen?":             "new_number",
		"Hi mum, I lost my phone, this is my new number":                                                      "new_number",
		"Kun je vandaag nog € 850 overmaken? Ik leg het later uit":                                            "money",
		"I need you to buy 5 Steam gift cards and send the codes":                                             "money",
		"Let op: ons rekeningnummer is gewijzigd, betaal voortaan op NL00BANK0123456789":                      "bank",
		"Please note our new bank details for the invoice":                                                    "bank",
		"Invest in bitcoin with me, guaranteed profit of 30% a week. Join on Telegram":                        "investment",
		"Hello, I am HR. Part-time job from home, 200 euro per day. Interested? Reply":                        "job",
		"Gefeliciteerd! U heeft een iPhone gewonnen, claim hem nu":                                            "prize",
		"Uw pakket kan niet worden bezorgd. Betaal de invoerkosten: https://post-pakket.example/nl":           "pressure",
		"Your account has been suspended. Verify now: bank-login.example/id":                                  "pressure",

		"": "", "ok": "",
		"Je kunt binnen vijf minuten een nieuwe bankrekening openen":                          "",
		"Kun je me de code van de voordeur sturen?":                                           "",
		"Your WhatsApp code: 123-456. Don't share this code with others":                      "",
		"Je inlogcode is 482913. Deel deze code nooit met iemand.":                            "",
		"Your code is 123456. Never send me or anybody else this verification code.":          "",
		"Ik heb de code gereviewd, kun je inloggen op staging en kijken?":                     "",
		"Mijn nieuwe huisnummer is 14":                                                        "",
		"Zullen we vandaag de rekening betalen? Het was 40 euro":                              "",
		"Ik heb een cadeaukaart gekocht voor Anna":                                            "",
		"Je pakket wordt vandaag bezorgd: https://jouw.postnl.nl/track/3S":                    "",
		"Your payment failed, see https://www.paypal.com/myaccount":                           "",
		"We hebben gewonnen! 3-1":                                                             "",
		"De betaling is mislukt, ik probeer het morgen nog een keer":                          "",
		"Ik zoek een bijbaan, iets van 15 euro per uur":                                       "",
		"Did you read the article about crypto and how the market went down this week?":       "",
		"Mijn telefoon is kapot, kun je me via mail bereiken? Ik zit op nummer 12 in de zaal": "",
	} {
		if got := kinds(Words(text)); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}

func TestLinks(t *testing.T) {
	t.Parallel()
	for text, want := range map[string]string{
		"kijk op https://paypa1.com/login":                "lookalike",
		"log in: rnicrosoft.com/account":                  "lookalike",
		"https://paypal.com@evil.example/x":               "link",
		"http://203.0.113.7/login":                        "link",
		"http://192.168.1.10:8080 is mijn NAS":            "",
		"https://www.paypal.com/x en mail@paypa1.com":     "",
		"jan.smit@rnicrosoft.com":                         "",
		"Zie rapport.pdf en Node.js. Goed.Dan morgen":     "",
		"https://github.com/IAMichan/Atrium/pull/1 klaar": "",
	} {
		if got := kinds(Links(Find(text), nil)); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}

func TestDisguised(t *testing.T) {
	t.Parallel()
	to, _ := url.Parse("https://evil.example/login")
	if shown, real, found := Disguised("www.bank.nl", to); !found || shown != "www.bank.nl" || real != "evil.example" {
		t.Errorf("%q %q %v", shown, real, found)
	}
	for _, text := range []string{"click here", "report.pdf", "evil.example/other", "www.evil.example"} {
		if _, _, found := Disguised(text, to); found {
			t.Errorf("%q is no disguise", text)
		}
	}
}

func TestFile(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]struct{ found, always bool }{
		"invoice.pdf.exe": {true, true}, "foto.jpg .scr": {true, true}, "invoice\u202efdp.exe": {true, true}, "setup.exe": {true, false}, "Atrium.dmg": {true, false},
		"invoice.pdf": {}, "app.ts": {}, "archive.tar.gz": {}, "": {},
	} {
		got := File(name)
		if (len(got) > 0) != want.found || want.found && got[0].Always != want.always {
			t.Errorf("%q: %+v", name, got)
		}
	}
}

func TestBrand(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ name, domain, want string }{
		{"PostNL", "track-parcel.example", "postnl"}, {"Rabobank Klantenservice", "mail.example.com", "rabobank"}, {"PayPal", "paypal-help.example", ""},
		{"PostNL", "edm.postnl.nl", ""}, {"Amazon Web Services", "amazonaws.com", ""}, {"ABN AMRO", "nl.abnamro.com", ""}, {"Applebaum, Kim", "firm.example", ""}, {"Ann Baker", "bakery.example", ""}, {"", "x.example", ""},
	} {
		if got := Brand(c.name, c.domain); got != c.want {
			t.Errorf("%s <%s>: %q, want %q", c.name, c.domain, got, c.want)
		}
	}
}

func BenchmarkOrdinaryMessage(b *testing.B) {
	const text = "Hoi, ik ben er rond half acht. Zal ik nog iets meenemen? Kijk anders even op https://www.example.com/menu wat je lekker vindt."
	for b.Loop() {
		Words(text)
		Links(Find(text), nil)
	}
}
