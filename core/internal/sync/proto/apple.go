package proto

// MaxAppleMessage is how large a sealed notification for the app on an iPhone can be: Apple takes 4096
// bytes, with the rest of the message, and base64 makes it a third larger.
const MaxAppleMessage = 2920

// AppleDevice is the app on an iPhone or iPad that wants notifications (POST /v1/apple).
type AppleDevice struct {
	Token string `json:"token"` // what Apple calls that device, hexadecimal
	Test  bool   `json:"test"`  // put there by Xcode: Apple has another service for it
}

// AppleID is what this server calls it.
type AppleID struct {
	ID string `json:"id"`
}

// AppleMessage is a notification for it, sealed for that device (POST /v1/apple/{id}).
type AppleMessage struct {
	Data  []byte `json:"data"`
	Topic string `json:"topic,omitempty"`
	TTL   int    `json:"ttl"` // seconds
	// Quiet shows nothing: the app takes notifications away with it that were read somewhere else.
	Quiet bool `json:"quiet,omitempty"`
}
