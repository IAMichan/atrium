// Package scam recognises messages that may be a trick: phishing, fake shops and banks, people who
// pretend to be family, and links and files that are not what they look like. It is used for chats and
// mail. Everything happens on this computer: no message, link or address goes to anybody.
//
// A warning that is wrong most of the time teaches people to ignore warnings, so a rule needs several
// signs together, and when in doubt it says nothing. No warning is no proof that something is safe.
package scam

import (
	"fmt"
	"net/netip"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strings"
)

// The kinds of warning.
const (
	KindCode      = "code"       // asks for a code that somebody got
	KindSecret    = "secret"     // asks for a password, PIN or recovery phrase
	KindFamily    = "new_number" // "mum, this is my new number"
	KindMoney     = "money"      // asks for money in a hurry, or for gift cards
	KindBank      = "bank"       // another account number to pay to
	KindInvest    = "investment" // profit that is too good
	KindJob       = "job"        // easy work that pays well
	KindPrize     = "prize"      // something was won
	KindPressure  = "pressure"   // an account or parcel, a problem, and a link
	KindLink      = "link"       // a link that opens something else than it says
	KindLookalike = "lookalike"  // a domain that looks like another
	KindFile      = "file"       // a file that is a program
)

// Warning is one thing to look at, in calm words.
type Warning struct {
	Kind string
	Text string
	// Always says that it counts from anybody. An account of a friend can be stolen too. The others
	// only mean something when they come from a stranger.
	Always bool
}

type rule struct {
	kind, text string
	always     bool
	// link asks for a link to a site that is not one of the well-known real ones.
	link bool
	// hints are a quick look: without one of these the rest cannot match.
	hints []string
	all   []*regexp.Regexp
	not   *regexp.Regexp // and this makes it something else
}

func re(s string) *regexp.Regexp { return regexp.MustCompile(s) }

// gap is a few words in the same sentence.
const gap = `[^.!?\n]{0,60}`

// toMe are ways to ask for something: "send me", "stuur mij", "schick mir".
const toMe = `(?:\b(?:send|give|tell|forward|text|read) (?:it to |that to )?me\b|\b(?:stuur|geef|app|sms|zeg|vertel|lees)\b[^.!?\n]{0,20}\b(?:me|mij)\b|\b(?:schicke?|sende?|gib|sage?|leite)\b[^.!?\n]{0,20}\bmir\b|\b(?:envoie|envoyez|donne|donnez|transmets|transmettez|dis|dites)[- ]moi\b|\b(?:env[ií]a|manda|da|di|pasa|reenv[ií]a|dime|dame)(?:me)?\b)`

// asks is for "send me the X" and for "can you send the X to me" as Dutch and German say it.
func asks(what string) *regexp.Regexp {
	return re(toMe + gap + what + `|\b(?:me|mij|mir)\b` + gap + what + gap + `\b(?:sturen|doorsturen|geven|doorgeven|appen|schicken|geben|senden|weiterleiten)\b`)
}

// rules are in the order in which they are shown. The text is in small letters already.
var rules = []rule{
	{
		kind: KindCode, always: true,
		text:  "This asks for a code that you got. With that code somebody can take over your account. Never pass it on, also not to somebody you know.",
		hints: []string{"code", "código", "codigo"},
		all: []*regexp.Regexp{
			asks(`\b(?:\w*code|c[oó]digo)\b`),
			re(`whatsapp|\bsms\b|text message|verif|inlog|log ?in|sign[- ]?in|anmelde|bevestig|best[aä]tig|confirm|cijfer|digit|stellig|chiffres|d[ií]gitos|per ongeluk|by (?:accident|mistake)|accidentally|aus versehen|versehentlich|par erreur|por error`),
		},
	},
	{
		kind:  KindSecret,
		text:  "This asks for a password, PIN or other secret. A bank or company never does that.",
		hints: []string{"passw", "wachtwoord", "pin", "phrase", "herstelzin", "cvc", "cvv", "mot de passe", "contraseña", "kaartnummer", "card number"},
		all:   []*regexp.Regexp{asks(`(?:\bpasswor[dt]|\bwachtwoord|\bpin(?:code| code|-code)?\b|(?:seed|recovery|secret) phrase|herstelzin|\bcv[cv]\b|mot de passe|contraseña|kaartnummer|card number)`)},
	},
	{
		kind:  KindFamily,
		text:  "Somebody who says they have a new number can be anyone. Call the number you already had before you answer or pay.",
		hints: []string{"numm", "numb", "numé", "nume", "núme"},
		all: []*regexp.Regexp{
			re(`\b(?:new|nieuwe?|neue|nouveau|nuevo)\b[^.!?\n]{0,20}(?:number|\w*nummer|num[eé]ro|n[uú]mero)`),
			re(`\b(?:mam|mama|mamma|mum|mom|dad|pap|papa|oma|opa|maman|mami|mutti)\b|kapot|broken|\bstuk\b|kaputt|cass[ée]|\broto\b|\blost\b|kwijt|verloren|perdu|perdido`),
		},
	},
	{
		kind:  KindMoney,
		text:  "This asks for gift cards. Nobody who means well wants to be paid with those.",
		hints: []string{"gift", "cadeau", "geschenk", "regalo", "paysafe", "steam", "itunes", "google play"},
		all: []*regexp.Regexp{
			re(`gift ?cards?|cadeau ?(?:kaart|bon)|geschenkkarte|gutscheinkarte|cartes? cadeau|tarjetas? (?:de )?regalo|paysafe|(?:steam|itunes|google play)[- ]?(?:card|kaart|karte)`),
			re(`\b(?:buy|purchase|koop|kopen|halen|kaufen?|ach[eè]te[rz]?|comprar?|compres)\b`),
			re(`\b(?:codes?|photos?|foto'?s?|urgent|spoed|dringend|quickly|snel|schnell|urgente|for me|voor mij|voor me|für mich|pour moi|para m[ií])\b`),
		},
	},
	{
		kind:  KindMoney,
		text:  "This asks for money in a hurry. Call the person on a number you know before you pay.",
		hints: []string{"overmak", "voorschie", "transfer", "wire", "lend", "loan", "überweis", "prête", "virement", "prest", "betalen"},
		all: []*regexp.Regexp{
			re(`overmaken|voorschiet|\b(?:betalen|transfer|wire)\b|\b(?:lend|loan) me\b|überweis|pr[eê]te[rz]?[- ]moi|virement|prestar|transferir`),
			re(`\b(?:urgent|urgently|spoed|met spoed|dringend|vandaag nog|right now|nu meteen|immediately|asap|as soon as possible|zo snel mogelijk|heute noch|sofort|en urgence|aujourd'hui|urgente|hoy mismo)\b`),
			re(`[€$£] ?\d|\d ?(?:€|euro?\b|eur\b|usd\b|dollar)|\b(?:geld|money|argent|dinero)\b`),
		},
	},
	{
		kind:  KindBank,
		text:  "This gives another account number to pay to. Check that with somebody you know there, on a number you already had.",
		hints: []string{"iban", "bank", "account number", "rekeningnummer", "konto", "compte", "cuenta"},
		all: []*regexp.Regexp{re(`\b(?:new|changed|updated|different)\b[^.!?\n]{0,20}\b(?:bank(?:ing)? (?:account|details)|iban|account number)\b|\b(?:bank(?:ing)? (?:account|details)|iban|account number)\b[^.!?\n]{0,25}\b(?:changed|updated)\b|` +
			`\b(?:nieuwe?|gewijzigde?|ander)\b[^.!?\n]{0,15}(?:rekeningnummer|bankrekening|\biban\b|bankgegevens)|(?:rekeningnummer|bankrekening|\biban\b|bankgegevens)[^.!?\n]{0,30}(?:gewijzigd|veranderd|aangepast)|` +
			`\b(?:neue|geänderte)\w*\b[^.!?\n]{0,15}(?:bankverbindung|kontonummer|\biban\b)|(?:bankverbindung|kontonummer)[^.!?\n]{0,25}geändert|` +
			`nouve(?:au|lles)[^.!?\n]{0,15}(?:coordonnées bancaires|compte bancaire|\biban\b)|nuev[oa]s?[^.!?\n]{0,15}(?:cuenta bancaria|datos bancarios|\biban\b)`)},
		// "Open a new bank account" is an advertisement.
		not: re(`\b(?:open|opens|opening|openen|geopend|eröffne\w*|ouvr\w+|abr\w+)\b`),
	},
	{
		kind:  KindInvest,
		text:  "This promises easy profit. Offers like this from a stranger are nearly always a trick.",
		hints: []string{"bitcoin", "crypto", "krypto", "cripto", "forex", "trading", "invest", "beleg", "usdt"},
		all: []*regexp.Regexp{
			re(`bitcoin|crypto|krypto|cripto|forex|\btrading\b|\binvest|\bbeleg|\busdt\b`),
			re(`guarante|gegarandeerd|garantiert|garanti|garantiza|\bprofits?\b|\bwinst|rendement|\bgewinn|rendite|b[eé]n[eé]fice|ganancia|double your|verdubbel|passive income|passief inkomen`),
			re(`whatsapp|telegram|\d ?%|[€$£] ?\d|\d ?(?:€|euro?\b|usd)|https?://|\bt\.me/|\bjoin\b|contact me|\bdm\b`),
		},
	},
	{
		kind:  KindJob,
		text:  "Easy work that pays well, offered by a stranger, is a well-known trick. Never pay or give your details to start.",
		hints: []string{"part", "remote", "online", "thuis", "bijbaan", "from home", "teilzeit", "télétravail", "desde casa"},
		all: []*regexp.Regexp{
			re(`part[- ]?time|\bremote\b|online (?:job|work|werk)|thuiswerk|vanuit huis|bijbaan|from home|teilzeit|homeoffice|télétravail|desde casa`),
			re(`[€$£] ?\d|\d ?(?:€|euro?\b|eur\b|usd\b|dollar)`),
			re(`(?:a|per|each) day|per dag|daily|dagelijks|pro tag|täglich|par jour|al día|a week|per week`),
			re(`whatsapp|telegram|recruit|\bhr\b|interested|interesse|geïnteresseerd|interessiert|intéress|interesad|reply|no experience|geen ervaring`),
		},
	},
	{
		kind:  KindPrize,
		text:  "This says that you won something. If you did not take part in anything, it is a trick.",
		hints: []string{"won", "selected", "gewonnen", "geselecteerd", "gagné", "ganado"},
		all: []*regexp.Regexp{
			re(`\byou(?:'ve| have)?(?: been)? (?:won|selected)\b|\b(?:je|u|jij) (?:hebt|heb|heeft|bent)\b[^.!?\n]{0,40}(?:gewonnen|geselecteerd)|sie haben[^.!?\n]{0,40}gewonnen|vous avez (?:été sélectionné|gagné)|(?:has|ha) ganado`),
			re(`claim|\bprize|\bprijs\b|\bgewinn\b|iphone|voucher|cadeaubon|waardebon|gutschein|\bprix\b|\blot\b|premio|lottery|loterij`),
		},
	},
	{
		kind: KindPressure, link: true,
		text:  "This says there is a problem and wants you to open a link. Do not use the link: open the app or type the address of the company yourself.",
		hints: []string{"account", "rekening", "pas", "pakket", "parcel", "package", "deliver", "bezorg", "zending", "boete", "fine", "belasting", "tax", "konto", "paket", "colis", "compte", "cuenta", "paquete", "multa", "digid", "subscription", "abonnement", "payment", "betaling"},
		all: []*regexp.Regexp{
			re(`\baccount|\brekening|\b(?:bank)?pas(?:je)?\b|pakket|parcel|package|deliver|bezorg|zending|boete|\bfine\b|belasting|\btax\b|\bkonto|\bpaket|\bcolis\b|\bcompte\b|\bcuenta\b|\bpaquete\b|\bmulta\b|digid|subscription|abonnement|\bpayment|\bbetaling`),
			re(`geblokkeerd|opgeschort|verlopen|verloopt|suspend|\bblocked|\blocked\b|expire|gesperrt|läuft ab|suspendu|bloqu|verifieer|\bverify\b|confirm your|bevestig (?:je|uw)|update your|invoerkosten|inklaring|customs fee|zollgebühr|frais de douane|aduana|on hold|(?:delivery|payment) failed|(?:bezorging|betaling) (?:is )?mislukt|niet (?:worden )?bezorgd|could not be delivered|openstaande?\b|outstanding|deurwaarder|final notice|laatste (?:kans|waarschuwing|herinnering)`),
		},
	},
}

// refuses is for a text that warns against it itself: "never send anybody this code".
var refuses = re(`\b(?:never|nooit|do not|don't|don’t|niemals|niemandem|ne (?:jamais|partagez)|nunca)\b[^.!?\n]{0,60}(?:code|passw|wachtwoord|pin|contraseña|c[oó]digo|mot de passe|phrase)|(?:code|passw|wachtwoord|pin|c[oó]digo)[^.!?\n]{0,40}\b(?:niet|nooit|nicht|niemals|nunca)\b`)

// longest is how much of a text counts. The trick is at the start, and this has to stay quick.
const longest = 4000

// Words looks at what a text asks. Links in it count for it, see Links for those themselves.
func Words(text string) []Warning {
	if len(text) < 15 {
		return nil
	}
	text = strings.ToLower(strings.ReplaceAll(clip(text, longest), "’", "'"))
	var out []Warning
	for _, r := range rules {
		if !slices.ContainsFunc(r.hints, func(h string) bool { return strings.Contains(text, h) }) ||
			slices.ContainsFunc(out, func(w Warning) bool { return w.Kind == r.kind }) ||
			slices.ContainsFunc(r.all, func(e *regexp.Regexp) bool { return !e.MatchString(text) }) ||
			r.not != nil && r.not.MatchString(text) {
			continue
		}
		if (r.kind == KindCode || r.kind == KindSecret) && refuses.MatchString(text) {
			continue
		}
		if r.link && !slices.ContainsFunc(Find(text), func(u *url.URL) bool { return !slices.Contains(imitated, Site(u.Hostname())) }) {
			continue
		}
		out = append(out, Warning{r.kind, r.text, r.always})
	}
	return out
}

func clip(s string, n int) string {
	if len(s) > n {
		s = strings.ToValidUTF8(s[:n], "")
	}
	return s
}

var address = regexp.MustCompile(`(?i)(?:https?://[^\s<>"'` + "`" + `]+|(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?:/[^\s<>"'` + "`" + `]*)?)`)

// Find gives the links in a text, also those that are written without https.
func Find(text string) []*url.URL {
	if !strings.Contains(text, ".") {
		return nil
	}
	var out []*url.URL
	for _, at := range address.FindAllStringIndex(text, 30) {
		if at[0] > 0 && text[at[0]-1] == '@' {
			continue // the end of a mail address
		}
		raw := strings.TrimRight(text[at[0]:at[1]], ".,;:!?)]}*_")
		with := strings.Contains(raw, "://")
		if at[1] < len(text) && text[at[1]] == '@' && !with {
			continue // and the start of one
		}
		if !with {
			raw = "https://" + raw
		}
		u, err := url.Parse(raw)
		if err != nil || u.Hostname() == "" || !with && !RealTop(ASCIIHost(u.Hostname())) {
			continue
		}
		out = append(out, Unwrap(u))
	}
	return out
}

// Links looks at where links go. known are the sites of people that somebody writes with.
func Links(links []*url.URL, known []string) []Warning {
	for _, u := range links {
		host := ASCIIHost(u.Hostname())
		if like := Lookalike(host, known); like != "" {
			return []Warning{{KindLookalike, fmt.Sprintf("A link opens %s, which looks like %s but is another domain.", ShownDomain(host), like), true}}
		}
		// https://paypal.com@other.example opens other.example.
		if u.User != nil && ShownHost.MatchString(u.User.Username()) {
			return []Warning{FalseLink(u.User.Username(), ShownDomain(host))}
		}
		if ip, err := netip.ParseAddr(host); err == nil && ip.IsGlobalUnicast() && !ip.IsPrivate() {
			return []Warning{{KindLink, fmt.Sprintf("A link opens %s, a number in the place of a name. Real companies do not do that.", host), false}}
		}
	}
	return nil
}

// FalseLink warns about a link that shows another address than it opens.
func FalseLink(shown, real string) Warning {
	return Warning{KindLink, fmt.Sprintf("A link shows %s but opens %s.", shown, real), true}
}

// Disguised finds a link whose visible text is the address of another site.
func Disguised(text string, to *url.URL) (shown, real string, found bool) {
	m := ShownHost.FindStringSubmatch(strings.TrimSpace(text))
	if m == nil {
		return "", "", false
	}
	to = Unwrap(to)
	says := Site(ASCIIHost(m[1]))
	if says == Site(to.Hostname()) || !RealTop(says) {
		return "", "", false
	}
	return strings.ToLower(m[1]), ShownDomain(strings.ToLower(to.Hostname())), true
}

// programs are the ends of files that do something when they are opened.
var programs = []string{".exe", ".scr", ".bat", ".cmd", ".com", ".pif", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".ps1", ".hta", ".lnk", ".msi", ".msix", ".appx", ".reg", ".jar", ".iso", ".img", ".vhd", ".vhdx", ".apk", ".dmg", ".pkg", ".command", ".scpt"}

// papers are the ends of files that people open without a thought.
var papers = []string{".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".jpg", ".jpeg", ".png", ".mp4", ".mp3", ".csv"}

// File looks at the name of a file.
func File(name string) []Warning {
	// This letter turns the rest around: "invoice" + it + "fdp.exe" shows as invoiceexe.pdf.
	turned := strings.ContainsRune(name, '\u202e')
	name = strings.ToLower(strings.TrimRight(strings.ReplaceAll(name, "\u202e", ""), " ."))
	end := path.Ext(name)
	if !slices.Contains(programs, end) {
		return nil
	}
	if turned || slices.Contains(papers, path.Ext(strings.TrimRight(strings.TrimSuffix(name, end), " "))) {
		return []Warning{{KindFile, fmt.Sprintf("The file %s looks like a document but is a program. Do not open it.", name), true}}
	}
	return []Warning{{KindFile, fmt.Sprintf("The file %s is a program. Only open it when you asked for it.", name), false}}
}

// brands are names that criminals write under, with the word that the domain of the real one has.
var brands = []struct{ name, in string }{
	{"paypal", "paypal"}, {"microsoft", "microsoft"}, {"apple", "apple"}, {"amazon", "amazon"}, {"netflix", "netflix"}, {"docusign", "docusign"}, {"dropbox", "dropbox"}, {"whatsapp", "whatsapp"},
	{"coinbase", "coinbase"}, {"binance", "binance"}, {"rabobank", "rabobank"}, {"abn amro", "abnamro"}, {"abn-amro", "abnamro"}, {"ing bank", "ing"}, {"sns bank", "sns"}, {"bunq", "bunq"}, {"revolut", "revolut"},
	{"postnl", "postnl"}, {"dhl", "dhl"}, {"fedex", "fedex"}, {"belastingdienst", "belastingdienst"}, {"digid", "digid"}, {"mijnoverheid", "overheid"}, {"bol.com", "bol"}, {"marktplaats", "marktplaats"}, {"sparkasse", "sparkasse"}, {"deutsche post", "deutschepost"},
}

// Brand says which well-known company a name claims to be, when the domain is not of that company.
func Brand(name, domain string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	for _, b := range brands {
		rest, ok := strings.CutPrefix(name, b.name)
		if !ok || rest != "" && !strings.ContainsRune(" -|,:.®™", []rune(rest)[0]) {
			continue
		}
		if !strings.Contains(strings.ReplaceAll(strings.ToLower(Site(domain)), "-", ""), b.in) {
			return strings.TrimSpace(b.name)
		}
	}
	return ""
}
