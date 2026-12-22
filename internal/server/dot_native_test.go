package server

import "testing"

func TestDotActivityIdentifier(t *testing.T) {
	if !validDotID("topic:abc-123") {
		t.Fatal("valid activity rejected")
	}
	for _, id := range []string{"", ".", "..", "a/b", "a\\b", "a?b", "a#b", "a\nb"} {
		if validDotID(id) {
			t.Errorf("accepted invalid activity %q", id)
		}
	}
}
