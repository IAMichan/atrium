package bridges

import (
	"context"
	"testing"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/event"

	"github.com/IAMichan/atrium/core/internal/model"
)

// sentHistory puts a message in the connector's copy of what the phone sent while linking.
func sentHistory(t *testing.T, nb *netBridge, login, chat, sender, msgID string, ts int64, msg *waE2E.Message) {
	t.Helper()
	ctx := context.Background()
	raw, err := proto.Marshal(&waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{
		Key: &waCommon.MessageKey{ID: proto.String(msgID)}, Message: msg,
	}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = nb.db.Exec(ctx, `CREATE TABLE IF NOT EXISTS whatsapp_history_sync_message (
		bridge_id TEXT, user_login_id TEXT, chat_jid TEXT, sender_jid TEXT, message_id TEXT, timestamp BIGINT, data BLOB)`); err != nil {
		t.Fatal(err)
	}
	if _, err = nb.db.Exec(ctx, `INSERT INTO whatsapp_history_sync_message VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		string(nb.br.ID), login, chat, sender, msgID, ts, raw); err != nil {
		t.Fatal(err)
	}
}

func document(pages uint32) *waE2E.Message {
	// The way WhatsApp sends a document with a caption.
	return &waE2E.Message{DocumentWithCaptionMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
		DocumentMessage: &waE2E.DocumentMessage{PageCount: proto.Uint32(pages)},
	}}}
}

func TestFactsOfAMessage(t *testing.T) {
	for name, c := range map[string]struct {
		msg  *waE2E.Message
		want fileFacts
	}{
		"document": {document(3), fileFacts{pages: 3}},
		"gif":      {&waE2E.Message{VideoMessage: &waE2E.VideoMessage{Mimetype: proto.String("video/mp4"), GifPlayback: proto.Bool(true)}}, fileFacts{gif: true}},
		"video":    {&waE2E.Message{VideoMessage: &waE2E.VideoMessage{Mimetype: proto.String("video/mp4")}}, fileFacts{}},
		"round":    {&waE2E.Message{PtvMessage: &waE2E.VideoMessage{Mimetype: proto.String("video/mp4")}}, fileFacts{round: true}},
	} {
		raw, err := proto.Marshal(&waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{Key: &waCommon.MessageKey{ID: proto.String("x")}, Message: c.msg}})
		if err != nil {
			t.Fatal(err)
		}
		if got := factsIn(raw); got != c.want {
			t.Errorf("%s: %+v", name, got)
		}
		file, mc, kind := fileIn(&events.Message{Message: c.msg})
		if name == "document" {
			continue // the caption wrapper is taken off before fileIn
		}
		if file == nil {
			t.Fatalf("%s: no file", name)
		}
		mc.URL = contentURI("abc")
		if a := newLocalMX(&Manager{}, "whatsapp").attachments(context.Background(), mc, kind); len(a) != 1 || a[0].GIF != c.want.gif || a[0].Round != c.want.round {
			t.Errorf("%s: %+v", name, a)
		}
	}
	_, mc, kind := fileIn(&events.Message{Message: document(3).GetDocumentWithCaptionMessage().GetMessage()})
	mc.URL = contentURI("abc")
	mc.Info.MimeType = "application/pdf"
	if a := newLocalMX(&Manager{}, "whatsapp").attachments(context.Background(), mc, kind); len(a) != 1 || a[0].Pages != 3 {
		t.Errorf("document: %+v", a)
	}
	// The connector marks a GIF itself.
	mc = &event.MessageEventContent{URL: contentURI("abc"), Info: &event.FileInfo{MimeType: "video/mp4", MauGIF: true}}
	if a := newLocalMX(&Manager{}, "whatsapp").attachments(context.Background(), mc, "video"); !a[0].GIF {
		t.Errorf("from the connector: %+v", a)
	}
	mc.Info = &event.FileInfo{MimeType: "video/mp4", Extra: map[string]any{telegramRound: true}}
	if a := newLocalMX(&Manager{}, "telegram").attachments(context.Background(), mc, "video"); !a[0].Round {
		t.Errorf("from Telegram: %+v", a)
	}
}

func TestANewVideoMessageIsRound(t *testing.T) {
	m, _, client, _ := startLater(t)
	chat := types.NewJID("31600000001", types.DefaultUserServer)
	info := &types.MessageInfo{ID: "PTV1", MessageSource: types.MessageSource{Chat: chat, Sender: chat}}
	ref := mediaIDFromURI(laterURI(waid.MakeMediaID(info, "", client.login.ID, []byte("v"), "")))
	m.noteFile(&events.Message{Info: *info, Message: &waE2E.Message{PtvMessage: &waE2E.VideoMessage{}}})
	for _, want := range []bool{true, false} { // what was kept is used once
		a := model.Attachment{Kind: "video", RetryRef: ref}
		if m.addFacts(context.Background(), "signal", &a, 5000_000); a.Round != want {
			t.Errorf("round: %v, want %v", a.Round, want)
		}
	}
}

func TestGuessAtAnOlderVideoMessage(t *testing.T) {
	video := model.Attachment{Kind: "video", Width: 480, Height: 480, DurationMS: 50_000}
	guess := func(change func(*model.Message)) bool {
		msg := &model.Message{Attachments: []model.Attachment{video}}
		change(msg)
		return looksRound(msg)
	}
	if !guess(func(*model.Message) {}) {
		t.Error("a video message was not recognised")
	}
	for name, change := range map[string]func(*model.Message){
		"with a text": func(m *model.Message) { m.Text = "Look" },
		"forwarded":   func(m *model.Message) { m.Forwarded = &model.Forwarded{} },
		"wide":        func(m *model.Message) { m.Attachments[0].Width = 848 },
		"large":       func(m *model.Message) { m.Attachments[0].Width, m.Attachments[0].Height = 1080, 1080 },
		"long":        func(m *model.Message) { m.Attachments[0].DurationMS = 61_000 },
		"a GIF":       func(m *model.Message) { m.Attachments[0].GIF = true },
	} {
		if guess(change) {
			t.Errorf("%s: not a video message", name)
		}
	}
}

func TestPagesOfANewDocument(t *testing.T) {
	m, _, client, _ := startLater(t)
	nb, err := m.net("signal")
	if err != nil {
		t.Fatal(err)
	}
	chat := types.NewJID("31600000001", types.DefaultUserServer)
	info := &types.MessageInfo{ID: "DOC1", MessageSource: types.MessageSource{Chat: chat, Sender: chat}}
	ref := mediaIDFromURI(laterURI(waid.MakeMediaID(info, "", client.login.ID, []byte("v"), "")))
	pages := func() int {
		a := model.Attachment{Kind: "file", RetryRef: ref}
		m.addFacts(context.Background(), "signal", &a, 5000_000)
		return a.Pages
	}
	if n := pages(); n != 0 {
		t.Errorf("from nowhere: %d", n)
	}
	m.noteFile(&events.Message{Info: *info, Message: &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{PageCount: proto.Uint32(7)}}})
	if n := pages(); n != 7 {
		t.Errorf("of a message that came in: %d", n)
	}
	sentHistory(t, nb, "another-account", chat.String(), "", "DOC1", 5000, document(1))
	sentHistory(t, nb, string(client.login.ID), chat.String(), "", "DOC1", 5000, document(4))
	if n := pages(); n != 4 {
		t.Errorf("of an older message: %d", n)
	}
}

func TestOlderDocumentsAndGIFsAreLookedUpOnce(t *testing.T) {
	m, nb, _, msgID := forgottenPhoto(t, longGone, "")
	ctx := context.Background()
	raw, err := proto.Marshal(&waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{
		Key: &waCommon.MessageKey{ID: proto.String("OLD1")}, Message: document(12),
	}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = nb.db.Exec(ctx, `UPDATE whatsapp_history_sync_message SET data = $1`, raw); err != nil {
		t.Fatal(err)
	}
	waiting := func() {
		t.Helper()
		a := model.Attachment{Kind: "file", Name: "a.pdf", State: model.MediaOnDemand, RetryRef: "r"}
		if _, err := m.store.SetAttachments(ctx, msgID, []model.Attachment{a}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = m.store.FillNotice(ctx, msgID, "media", "", "", []model.Attachment{{Kind: "file"}}); err != nil {
		t.Fatal(err)
	}
	waiting()
	if err = m.store.SetCoreState(ctx, factsState, ""); err != nil {
		t.Fatal(err)
	}
	m.backfillFileFacts(ctx, nb)
	if _, a := attachmentOf(t, m, msgID); a.Pages != 12 || a.RetryRef != "r" || a.Name != "a.pdf" || a.State != model.MediaOnDemand {
		t.Errorf("got %+v", a)
	}
	waiting()
	m.backfillFileFacts(ctx, nb)
	if _, a := attachmentOf(t, m, msgID); a.Pages != 0 {
		t.Errorf("looked twice: %+v", a)
	}
}

func TestOlderVideoMessagesAreFoundAfterAnUpdate(t *testing.T) {
	m, nb, _, msgID := forgottenPhoto(t, longGone, "")
	ctx := context.Background()
	if _, err := m.store.FillNotice(ctx, msgID, "media", "", "", []model.Attachment{{Kind: "video"}}); err != nil {
		t.Fatal(err)
	}
	set := func(a model.Attachment) {
		t.Helper()
		if _, err := m.store.SetAttachments(ctx, msgID, []model.Attachment{a}); err != nil {
			t.Fatal(err)
		}
		if err := m.store.SetCoreState(ctx, factsState, factsNoRound); err != nil {
			t.Fatal(err)
		}
		m.backfillFileFacts(ctx, nb)
	}
	video := model.Attachment{ID: "v", Kind: "video", Width: 480, Height: 480, DurationMS: 50_000}
	raw := func(msg *waE2E.Message) {
		t.Helper()
		data, err := proto.Marshal(&waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{Key: &waCommon.MessageKey{ID: proto.String("OLD1")}, Message: msg}})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = nb.db.Exec(ctx, `UPDATE whatsapp_history_sync_message SET data = $1`, data); err != nil {
			t.Fatal(err)
		}
	}
	// What the phone said goes before how it looks.
	raw(&waE2E.Message{VideoMessage: &waE2E.VideoMessage{}})
	if set(video); isRound(t, m, msgID) {
		t.Error("an ordinary video became round")
	}
	raw(&waE2E.Message{PtvMessage: &waE2E.VideoMessage{}})
	if set(video); !isRound(t, m, msgID) {
		t.Error("the phone said it is a video message")
	}
	if _, err := nb.db.Exec(ctx, `DELETE FROM whatsapp_history_sync_message`); err != nil {
		t.Fatal(err)
	}
	if set(video); !isRound(t, m, msgID) {
		t.Error("it looks like a video message")
	}
}

func isRound(t *testing.T, m *Manager, msgID string) bool {
	t.Helper()
	_, a := attachmentOf(t, m, msgID)
	return a.Round
}
