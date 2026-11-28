package wxchannels

import (
	"os/exec"
	"strings"
	"testing"
)

func TestRegisterChannelsAPIExports(t *testing.T) {
	for _, tc := range []struct{ source, want string }{
		{`const a = {}; export{a as finderGetPlayHistory}`, `{a,finderGetPlayHistory:a}`},
		{`export { a as default }; export { b as finderSearch }`, `{b,finderSearch:b}`},
		{`export{$a as finderSearch}`, `{$a,finderSearch:$a}`},
	} {
		got := registerChannelsAPIExports(tc.source)
		if !strings.Contains(got, tc.want) {
			t.Errorf("missing %q in %s", tc.want, got)
		}
	}
}
func TestRegisterChannelsAPIExportsLeavesReexportsAlone(t *testing.T) {
	source := `export { finderSearch } from "./search.js";`
	if got := registerChannelsAPIExports(source); got != source {
		t.Fatalf("re-export modified: %s", got)
	}
}

func TestRegisterChannelsAPIExportsExecutable(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	script := `let seen; globalThis.WXU = { emit: (_event, value) => seen = value }; const a = () => 42; export {a as finderGetPlayHistory};`
	script = registerChannelsAPIExports(script) + `if (seen.finderGetPlayHistory() !== 42) throw new Error("lost API export");`
	if output, err := exec.Command(node, "--input-type=module", "-e", script).CombinedOutput(); err != nil {
		t.Fatalf("injected module failed: %v: %s", err, output)
	}
}
