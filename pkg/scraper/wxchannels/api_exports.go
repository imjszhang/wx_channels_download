package wxchannels

import (
	"regexp"
	"strings"
)

var channelsExportBlock = regexp.MustCompile(`\bexport\s*\{([^}]*)\}(\s*from\s*["'][^"']*["'])?`)
var channelsIdentifier = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)

// Preserve exported API names as well as minified locals. Re-exports have no
// local binding and must not be referenced by an injected expression.
func registerChannelsAPIExports(script string) string {
	return channelsExportBlock.ReplaceAllStringFunc(script, func(block string) string {
		match := channelsExportBlock.FindStringSubmatch(block)
		if match[2] != "" {
			return block
		}
		entries := []string{}
		for _, item := range strings.Split(match[1], ",") {
			fields := strings.Fields(item)
			if len(fields) == 0 || !channelsIdentifier.MatchString(fields[0]) {
				continue
			}
			local := fields[0]
			entries = append(entries, local)
			if len(fields) == 3 && fields[1] == "as" && channelsIdentifier.MatchString(fields[2]) {
				entries = append(entries, fields[2]+":"+local)
			}
		}
		if len(entries) == 0 {
			return block
		}
		return `;typeof WXU !== "undefined" && WXU.emit("channels:APILoaded",{` + strings.Join(entries, ",") + `});` + block
	})
}
