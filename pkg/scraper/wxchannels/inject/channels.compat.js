// New WeChat versions route Channels windows into a local LiteApp. Use the
// official web fallback for windows opened by the share-preview page so the
// HTTP-injected Channels API bridge can remain connected.
(function () {
  if (window.location.pathname.indexOf("/finder-preview/pages/") !== 0) {
    return;
  }

  function install() {
    var bridge = window.WeixinJSBridge;
    if (!bridge || typeof bridge.invoke !== "function") {
      return;
    }
    var original = bridge.invoke;
    if (original.__wxChannelsWebFallback) {
      return;
    }
    function invoke() {
      var args = Array.prototype.slice.call(arguments);
      var params = args[1];
      if (
        args[0] === "openUrlWithExtraWebview" &&
        params &&
        typeof params.url === "string"
      ) {
        try {
          var url = new URL(params.url);
          if (
            url.protocol === "https:" &&
            url.host === "channels.weixin.qq.com" &&
            url.pathname.indexOf("/web/pages/") === 0
          ) {
            url.searchParams.set("skipLiteApp", "1");
            args[1] = Object.assign({}, params, { url: url.href });
          }
        } catch (_) {
          // An unsupported URL or parameter object must retain native behavior.
        }
      }
      return original.apply(this, args);
    }
    Object.defineProperty(invoke, "__wxChannelsWebFallback", { value: true });
    try {
      bridge.invoke = invoke;
    } catch (_) {
      // Some bridge implementations expose an immutable invoke method.
    }
  }

  install();
  document.addEventListener("WeixinJSBridgeReady", install);
})();
