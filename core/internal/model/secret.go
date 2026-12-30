package model

// KindSecret is the kind of a message that only Atrium can read, and of the cards with the keys for
// those (see the secret package).
const KindSecret = "secret"

// Secret is set on a message of that kind. What it says is not in it: the app asks for that when the
// person wants to see it.
type Secret struct {
	// Kind is "secret", "key" for the key of the sender, or "ask" when they ask for one too.
	Kind string `json:"kind"`
	// Raw is the text that the network has. It stays in the core.
	Raw string `json:"-"`
	// Waiting is how many secrets go by themselves once this question for a key is answered.
	Waiting int `json:"waiting,omitempty"`
	// Problem is why they could not go. They stay until the person tries again or cancels them.
	Problem string `json:"problem,omitempty"`
}

// SecretText is the line for lists of chats, notifications, search, exports and AI agents. The app
// translates these.
func SecretText(kind string) string {
	switch kind {
	case "key":
		return "Can get secrets now"
	case "ask":
		return "Wants to share secrets"
	}
	return "Secret message"
}

// SecretPerson is somebody in a chat, and whether they can get secrets.
type SecretPerson struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url,omitempty"`
	// State is "none" without a key, "ready", or "changed" when they sent another key than before.
	// Nothing goes to a new key before the person said that it is right.
	State string `json:"state"`
	// Key is their public key, the new one when it changed.
	Key string `json:"key,omitempty"`
	// Code is the same on both sides when nobody sits between them.
	Code     string `json:"code,omitempty"`
	Verified bool   `json:"verified"`
}

// States of a SecretPerson.
const (
	SecretNone    = "none"
	SecretReady   = "ready"
	SecretChanged = "changed"
)

// ChatSecrets is what the app needs to write a secret in a chat.
type ChatSecrets struct {
	People []SecretPerson `json:"people"`
	// Shared says that the others in this chat can have the key of the user from it.
	Shared bool `json:"shared"`
	// Room is how many bytes fit in one secret for everybody who can get it.
	Room int `json:"room"`
	// CanWait says that a secret can be written before the other person has a key: it goes when they
	// allow it. Not in a group, where the person chooses who can read each secret.
	CanWait bool `json:"can_wait"`
}

// OpenedSecret is what a secret says.
type OpenedSecret struct {
	Text string `json:"text"`
	// From is "you", "known" for the key of the sender that was known already, "new" for the first
	// one of them, and "other" when it was made with another key than theirs.
	From string `json:"from"`
}
