package agent

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// Claude Code cuts longer instructions off.
func TestInstructionsAreNotCutOff(t *testing.T) {
	if len(instructions) > maxInstructions {
		t.Errorf("%d characters", len(instructions))
	}
}

func TestFillIn(t *testing.T) {
	got, err := fillIn("Hi {{ name }}, {{n}} of {{n}}", map[string]any{"name": "Noor", "n": 3.0})
	if err != nil || got != "Hi Noor, 3 of 3" {
		t.Errorf("%q %v", got, err)
	}
	if _, err = fillIn("Hi {{name}}", nil); err == nil {
		t.Error("a field without a value")
	}
}

// What does not fit in one answer is named, so that the agent can ask for it.
func TestReadMailsNamesWhatIsLeft(t *testing.T) {
	long := strings.Repeat("a", maxReadText/2)
	c := readClient(t, func(w http.ResponseWriter, _ *http.Request) { fmt.Fprintf(w, `{"text":%q}`, long) })
	out, err := readMails(t.Context(), c, []string{"a", "b", "c", "c"})
	if err != nil {
		t.Fatal(err)
	}
	m := out.(map[string]any)
	if left := fmt.Sprint(m["not_read"]); len(m["mails"].([]any)) != 2 || left != "[c]" {
		t.Errorf("%d mails, left %s", len(m["mails"].([]any)), left)
	}
}
