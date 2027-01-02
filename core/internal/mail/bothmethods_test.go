package mail

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"slices"
	"strings"
	"testing"
)

// onlyHere are the methods of Service that Both leaves as they are, because they are about this
// computer: its web mailboxes, its settings, and what the program calls and not the app.
var onlyHere = strings.Fields(`
	AddSynced Answer Arrange CancelSignIn Close Connection Drop FinishMoves ForgetTalk
	ForgetWeb Guess HoldBoxes HoldOutlook Index Indexing Instance Jobs Junk KeepRule KeepTemplate
	LookedAtWeb MicrosoftApp OnChange OnNew Password Pictures PlacedRules PlannedData PutPhotos PutWeb
	PutWebFolders ReadWeb RefreshWeb RefreshWebRole Release RenewSignIn Scored SearchServer
	SendWebDraft SenderLogos SenderPhotos SetEmailCase SetIndexing SetLogo SetMicrosoftApp SetSession
	SetSyncedPassword SetWebUnread SetZone SignInState Start StartBoxes WebArchived WebDone WebDoneMany WebFolder
	WebFolders WebInTrash WebKept WebLeft WebNear WebSeen WebSeenAt WebTold`)

// Both embeds Service, so a method that is new there works at once and is silently only about the mail
// of this computer. Somebody has to choose that.
func TestEveryMethodSaysWhoseMailItIsAbout(t *testing.T) {
	t.Parallel()
	methods := map[string][]string{}
	files, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		if !strings.HasSuffix(f.Name(), ".go") || strings.HasSuffix(f.Name(), "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(token.NewFileSet(), f.Name(), nil, parser.SkipObjectResolution)
		if err != nil {
			t.Fatal(err)
		}
		for _, d := range parsed.Decls {
			fn, ok := d.(*ast.FuncDecl)
			if !ok || fn.Recv == nil || !fn.Name.IsExported() {
				continue
			}
			if star, ok := fn.Recv.List[0].Type.(*ast.StarExpr); ok {
				if of, ok := star.X.(*ast.Ident); ok {
					methods[of.Name] = append(methods[of.Name], fn.Name.Name)
				}
			}
		}
	}
	if len(methods["Both"]) == 0 {
		t.Fatal("no methods were found")
	}
	for _, name := range methods["Service"] {
		if !slices.Contains(methods["Both"], name) && !slices.Contains(onlyHere, name) {
			t.Errorf("Service.%s is new: give Both one for the mail in the Cloud too, or add it to onlyHere", name)
		}
	}
	for _, name := range onlyHere {
		if !slices.Contains(methods["Service"], name) || slices.Contains(methods["Both"], name) {
			t.Errorf("%s is no longer only of Service: take it out of onlyHere", name)
		}
	}
}
