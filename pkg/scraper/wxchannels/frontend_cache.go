package wxchannels

import "encoding/json"

// Page initialization failures are transient. Never retain them for the normal
// five-minute data-cache TTL, or reopening the page still returns the old error.
func cacheableFrontendResponse(raw json.RawMessage) bool {
	var response struct {
		ErrCode int             `json:"errCode"`
		Data    json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(raw, &response); err != nil {
		return false
	}
	return response.ErrCode == 0 && len(response.Data) > 0 && string(response.Data) != "null"
}
