package mail

import (
	"strings"
	"testing"

	"golang.org/x/net/html"
)

// after reads what the cleaner wrote as a browser does, and gives what should not be there any more.
func after(t *testing.T, out string) []string {
	t.Helper()
	doc, err := html.Parse(strings.NewReader(out))
	if err != nil {
		t.Fatal(err)
	}
	var found []string
	eachElement(doc, func(n *html.Node) {
		if dropped[n.DataAtom] {
			found = append(found, n.Data)
		}
		for _, a := range n.Attr {
			if a.Key == "href" && n.Data != "a" && n.Data != "area" || strings.HasPrefix(a.Key, "on") {
				found = append(found, n.Data+" "+a.Key+"="+a.Val)
			}
		}
	})
	return found
}

func TestAStyleSheetStaysAStyleSheet(t *testing.T) {
	t.Parallel()
	const late = `<meta http-equiv="refresh" content="0;url=https://example.com"><link rel="preconnect" href="https://example.com"><link rel="dns-prefetch" href="//example.com"><img src="x">`
	pages := []string{
		`<style>p{}<!--</style>` + late, `<noembed><style></noembed>` + late,
		`<svg><style>&lt;/style>` + late + `</style></svg>`, `<svg><style>&lt;\/style&gt;` + strings.NewReplacer("<", "&lt;").Replace(late) + `</style></svg>`,
	}
	hidden := strings.Replace(late, "<img", `<img onerror="x"`, 1)
	for _, end := range []string{`<\/style>`, `<\/STYLE >`, `\</style\>`, `<\\/\s\t\y\l\e>`, `</\style/>`, `<\` + "\n" + `/style>`, `<<!--/style>`, `<<!--!--/style>`, `<!<!----/style>`, `<\!--</sty\le>--\>`} {
		for _, around := range [][2]string{{"", ""}, {`p{background:url(`, `)}`}, {`p{background:url("`, `")}`}, {`p{content:"`, `"}`}, {`/*`, `*/`}, {`p{background:url('data:image/png,`, `')}`}, {`p{color:#fff;background:#fff}`, ``}} {
			pages = append(pages, `<style>`+around[0]+end+hidden+around[1]+`</style><p>text</p>`)
		}
	}
	for _, tag := range []string{"xmp", "noframes", "noembed", "plaintext"} {
		pages = append(pages, `<form><math><mtext></form><form><mglyph><`+tag+`></math>`+hidden, `<`+tag+`>`+hidden+`</`+tag+`>`)
	}
	pages = append(pages, `<form><math><mtext></form><form><mglyph><style></math>`+hidden)
	none := func(string) string { return "" }
	for _, page := range pages {
		for name, clean := range map[string]func(string) string{
			"light": func(s string) string { out, _ := cleanHTML(s, none); return out },
			"dark":  func(s string) string { out, _ := cleanDark(s, none, newDarkPage("0f1115")); return out },
			"edit":  func(s string) string { return editable(t, s) },
		} {
			once := clean(page)
			for _, x := range after(t, once) {
				t.Errorf("%s: %q leaves %s: %s", name, page, x, once)
			}
			for _, x := range after(t, clean(once)) {
				t.Errorf("%s twice: %q leaves %s", name, page, x)
			}
		}
	}
}

func editable(t *testing.T, source string) string {
	t.Helper()
	doc, err := parseHTML(source)
	if err != nil {
		t.Fatal(err)
	}
	(&cleaner{inline: func(string) string { return "" }}).walk(doc, 0)
	return innerHTML(doc, true)
}

func TestStyleSheetsKeepTheirRules(t *testing.T) {
	t.Parallel()
	out, _ := cleanHTML(`<style><!-- @media (width<600px){p{color:red}} @media (400px<=width){a>b{color:blue}} --></style><p>x`, func(string) string { return "" })
	if !strings.Contains(out, `<style> @media (width< 600px){p{color:red}} @media (400px<=width){a>b{color:blue}} --></style>`) {
		t.Error(out)
	}
}

func TestOnlyLinksHaveAnAddress(t *testing.T) {
	t.Parallel()
	for _, page := range []string{
		`<svg><image href="http://192.168.1.1/a"></svg>`, `<svg><image xlink:href="http://192.168.1.1/a"/></svg>`, `<svg><use href="http://192.168.1.1/a#b"/></svg>`,
		`<svg><filter><feImage href="http://192.168.1.1/a"/></filter></svg>`, `<svg><image><set attributeName="href" to="http://192.168.1.1/a"/></image></svg>`,
		`<svg><image><animate attributeName="href" values="http://192.168.1.1/a"/></image></svg>`, `<svg><rect fill="url(http://192.168.1.1/a#b)"/></svg>`,
		`<svg><rect mask="u\72l(http://192.168.1.1/a#b)"/></svg>`, `<svg><a href="http://192.168.1.1/a">x</a></svg>`, `<math><mi href="http://192.168.1.1/a">x</mi></math>`,
		`<p href="http://192.168.1.1/a">x</p>`, `<img xlink:href="http://192.168.1.1/a">`, `<svg><style>@imp<g/>ort "http://192.168.1.1/a"</style></svg>`,
	} {
		out, _ := cleanHTML(page, func(string) string { return "" })
		if strings.Contains(out, "@import") || strings.Contains(out, "192.168") && !strings.Contains(out, `@none`) {
			t.Errorf("%s became %s", page, out)
		}
	}
	const kept = `<a href="https://example.com/a">x</a><a href="mailto:ann@example.com">y</a><map><area href="https://example.com/b"/></map><svg><rect fill="url(#g)" transform="scale(2)"></rect></svg>`
	out, _ := cleanHTML(kept, func(string) string { return "" })
	for _, want := range []string{`href="https://example.com/a"`, `href="mailto:ann@example.com"`, `<area href="https://example.com/b"`, `fill="url(#g)"`, `transform="scale(2)"`} {
		if !strings.Contains(out, want) {
			t.Errorf("%s is gone: %s", want, out)
		}
	}
}
