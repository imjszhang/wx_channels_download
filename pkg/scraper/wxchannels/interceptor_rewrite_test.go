package wxchannels

import (
	"io"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/evanw/esbuild/pkg/api"
	"github.com/ltaoo/echo"
)

func rewriteMainForTest(t *testing.T, source string) string {
	t.Helper()
	req, _ := http.NewRequest("GET", "https://res.wx.qq.com/t/wx_fed/finder/web/web-finder/res/js/virtual_svg-icons-register.publish.test.js", nil)
	ctx := &echo.Context{Req: req, Res: &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/javascript"}}, Body: io.NopCloser(strings.NewReader(source))}}
	for _, plugin := range NewInterceptorPlugins(InterceptorConfig{Version: "test"}, nil) {
		if plugin.Match == "res.wx.qq.com" {
			plugin.OnResponse(ctx)
		}
	}
	result, err := ctx.GetResponseBody()
	if err != nil {
		t.Fatal(err)
	}
	parsed := api.Transform(result, api.TransformOptions{Loader: api.LoaderJS, LogLevel: api.LogLevelSilent})
	if len(parsed.Errors) > 0 {
		t.Fatalf("invalid rewritten JS: %s", parsed.Errors[0].Text)
	}
	return result
}

func TestLastRecommendationMethodDoesNotConsumeNextClass(t *testing.T) {
	source := `class FeedService {async getRecommendTabsFromService(){const t=await this.post();return {tagItem:[],resp:t}}}const API_CONFIG=[];class SearchService {constructor(){}async finderSearch(t){return t}async next(){return 1}} export {FeedService,SearchService};`
	rewritten := rewriteMainForTest(t, source)
	if !strings.Contains(rewritten, `const API_CONFIG=[];class SearchService`) {
		t.Fatal("recommendation method crossed class boundary")
	}
}

func TestCapturedUpstreamBundleRewrite(t *testing.T) {
	path := os.Getenv("WX_CHANNELS_UPSTREAM_FIXTURE")
	if path == "" {
		t.Skip("set WX_CHANNELS_UPSTREAM_FIXTURE to validate a captured public upstream bundle")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	rewriteMainForTest(t, string(b))
}
