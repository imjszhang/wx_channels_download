var ChannelsWSURL = ChannelsEnv.get("channelsWSURL");

function getShortUri(data) {
  var u = new URL(decodeURIComponent(data.url));
  var pathname = u.pathname;
  var m = pathname.match(/\/sph\/([a-zA-Z0-9]{1,})/);
  if (m) {
    return m[1];
  }
  return u.searchParams.get("id");
}
function withTimeout(promise, ms, message) {
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () {
      reject(new Error(message));
    }, ms);
    Promise.resolve(promise).then(
      function (value) {
        clearTimeout(timer);
        resolve(value);
      },
      function (err) {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
async function fetchExportIdWithShareId(data) {
  if (!data.url) {
    return [new Error("missing url"), null];
  }
  var uri = getShortUri(data);
  if (!uri) {
    return [new Error("can't get the uri from url, " + data.url), null];
  }
  await withTimeout(
    WXU.load_script(WXEnv.assetUrl("/public/axios.min.js")),
    4000,
    "load axios timed out",
  );
  await withTimeout(
    WXU.load_script(WXEnv.assetUrl("/wxchannels/inject/getFeedInfo.js")),
    4000,
    "load getFeedInfo timed out",
  );
  // await WXU.load_script(WXEnv.assetUrl("/public/merlin.js"));
  if (typeof getFeedInfo !== "function") {
    return [new Error("the getFeedInfo is not a function"), null];
  }
  var payload = {
    baseReq: {
      generalToken: "",
    },
    shortUri: uri,
  };
  /** @type {SharedFeedProfileResp} */
  try {
    var shared = await getFeedInfo(payload);
    if (shared.data) {
      if (shared.data.sceneInfo) {
        if (shared.data.sceneInfo.dynamicExportId) {
          return [null, shared.data.sceneInfo.dynamicExportId];
        }
        return [new Error("missing 'sceneInfo.dynamicExportId'"), null];
      }
      if (shared.data.errMsg) {
        if (shared.data.errMsg.title) {
          return [new Error(shared.data.errMsg.title), null];
        }
      }
    }
    return [new Error("getFeedInfo failed"), null];
  } catch (err) {
    return [err, null];
  }
}
async function fetchFeedProfileWith(data) {
  if (data.url && !data.oid && !data.nid && !data.eid) {
    if (String(data.url).indexOf("/sph") >= 0) {
      var resolved;
      try {
        resolved = await withTimeout(
          fetchExportIdWithShareId(data),
          6000,
          "resolve share link timed out",
        );
      } catch (timeoutErr) {
        return [timeoutErr, null];
      }
      var err = resolved[0];
      var eid = resolved[1];
      if (err || !eid) {
        return [err || new Error("share link did not return an export id"), null];
      }
      data.eid = eid;
    } else {
      try {
        var u = new URL(decodeURIComponent(data.url), window.location.origin);
        data.eid = u.searchParams.get("eid") || "";
        data.oid = WXU.Base64.decodeBase64ToUint64String(
          u.searchParams.get("oid") || "",
        );
        data.nid = WXU.Base64.decodeBase64ToUint64String(
          u.searchParams.get("nid") || "",
        );
      } catch (parseErr) {
        return [
          new Error("failed to parse feed URL: " + parseErr.message),
          null,
        ];
      }
    }
  }
  if (!data.eid && !data.oid) {
    return [new Error("missing oid, nid, and eid"), null];
  }
  if (!data.eid && !data.nid) {
    return [new Error("missing nid"), null];
  }
  var objectId = data.eid ? undefined : String(data.oid || "");
  if (objectId && objectId.indexOf("_") >= 0) {
    objectId = objectId.split("_")[0];
  }
  let payload = {
    needObject: 1,
    lastBuffer: "",
    scene: data.eid ? 141 : 146,
    direction: 2,
    identityScene: 2,
    pullScene: 6,
    objectid: objectId,
    objectNonceId: data.eid ? undefined : data.nid,
    encrypted_objectid: data.eid || "",
  };
  if (data.eid) {
    payload.traceBuffer = undefined;
  }
  try {
    var r = await WXU.API.finderGetCommentDetail(payload);
    return [null, r, payload];
  } catch (err) {
    return [err, null, null];
  }
}

function ChannelsWebsocketClient() {
  const WEBSOCKET_RETRY_INTERVAL = 5000;
  let websocket_ = null;
  let connection_promise_ = null;
  let retry_timer_ = null;
  function currentFinderUsername() {
    return typeof WXU.getFinderUsername === "function"
      ? WXU.getFinderUsername()
      : __wx_username;
  }
  let my_username = currentFinderUsername();
  const state = {
    connection_status: "disconnected",
  };

  WXU.onInit((data) => {
    my_username = currentFinderUsername() || data.mainFinderUsername || data.wxUsernameForH5;
  });

  function set_connection_status(status) {
    state.connection_status = status;
  }

  function cancel_retry() {
    if (retry_timer_ === null) {
      return;
    }
    clearTimeout(retry_timer_);
    retry_timer_ = null;
  }

  function schedule_retry() {
    if (state.connection_status === "connected" || retry_timer_ !== null) {
      return;
    }
    retry_timer_ = setTimeout(() => {
      retry_timer_ = null;
      methods.connect_local_ws().catch(() => {});
    }, WEBSOCKET_RETRY_INTERVAL);
  }

  const methods = {
    connect_local_ws() {
      if (
        state.connection_status === "connected" &&
        websocket_ &&
        websocket_.readyState === WebSocket.OPEN
      ) {
        return Promise.resolve(true);
      }
      if (connection_promise_) {
        return connection_promise_;
      }
      cancel_retry();
      set_connection_status("connecting");
      const connection_promise = new Promise((resolve, reject) => {
        let ws;
        try {
          ws = new WebSocket(ChannelsWSURL);
        } catch (error) {
          set_connection_status("disconnected");
          schedule_retry();
          reject(error);
          return;
        }
        websocket_ = ws;
        let opened = false;
        ws.onopen = () => {
          if (websocket_ !== ws) {
            ws.close();
            return;
          }
          opened = true;
          set_connection_status("connected");
          cancel_retry();
          resolve(true);
        };
        ws.onclose = (e) => {
          if (websocket_ !== ws) {
            return;
          }
          websocket_ = null;
          set_connection_status("disconnected");
          schedule_retry();
          if (opened) {
            WXU.error({
              source: "channels.ws.js:onclose",
              msg: `channels ws连接已关闭，reason: "${e.reason}"，code: "${e.code}"`,
            });
            WXU.log.flushNow();
            return;
          }
          reject(new Error("channels websocket connection closed"));
        };
        ws.onerror = (e) => {
          if (websocket_ !== ws) {
            return;
          }
          set_connection_status("disconnected");
          schedule_retry();
          if (!opened) {
            websocket_ = null;
            reject(
              e instanceof Error
                ? e
                : new Error("channels websocket connection failed"),
            );
            try {
              ws.close();
            } catch (error) {}
          }
        };
        ws.onmessage = (ev) => {
          const [err, msg] = WXU.parseJSON(ev.data);
          if (err) {
            return;
          }
          if (msg && msg.type === "api_call" && msg.data && msg.data.id != null) {
            // A failed or stalled page API must produce one correlated response.
            let answered = false;
            const replySocket = {
              send(body) {
                if (answered) return;
                answered = true;
                if (ws.readyState === WebSocket.OPEN) ws.send(body);
              },
            };
            withTimeout(
              Promise.resolve().then(() => methods.__wx_handle_api_call(msg.data, replySocket)),
              msg.data.key === "key:channels:contact_list" ? 18000 : 8000,
              "视频号页面接口响应超时，请重新打开视频号页面后重试",
            ).catch((error) => {
              replySocket.send(JSON.stringify({
                id: msg.data.id,
                data: { errCode: 1011, errMsg: (error && error.message) || String(error) },
              }));
            });
          }
        };
      });
      connection_promise_ = connection_promise;
      connection_promise.then(
        () => {
          if (connection_promise_ === connection_promise) {
            connection_promise_ = null;
          }
        },
        () => {
          if (connection_promise_ === connection_promise) {
            connection_promise_ = null;
          }
        },
      );
      return connection_promise;
    },
    reconnect_local_ws() {
      cancel_retry();
      return methods.connect_local_ws();
    },
    async __wx_handle_api_call(msg, socket) {
      var { id, key, data } = msg;
      WXU.log
        .Info()
        .Str("file", "/channels.ws.js")
        .Str("id", String(id))
        .Str("key", key)
        .JSON("data", data)
        .Msg("__wx_handle_api_call");
      function resp(body) {
        socket.send(
          JSON.stringify({
            id,
            data: body,
          }),
        );
      }
      if (key === "key:channels:contact_list") {
        let payload = {
          query: data.keyword,
          scene: 13,
          lastBuff: data.next_marker
            ? decodeURIComponent(data.next_marker)
            : "",
          requestId: String(new Date().valueOf()),
        };
        if (typeof WXU.API2.finderSearch !== "function") {
          throw new Error("视频号账号搜索接口尚未加载，请打开视频号搜索页面后重试");
        }
        var r = await WXU.API2.finderSearch(payload);
        console.log("[DOWNLOADER]finderSearch", r, payload);
        /** @type {SearchResp} */
        resp({
          ...r,
          payload,
        });
        return;
      }
      if (key === "key:channels:feed_list") {
        let payload = {
          username: data.username,
          finderUsername: currentFinderUsername(),
          lastBuffer: data.next_marker
            ? decodeURIComponent(data.next_marker)
            : "",
          needFansCount: 0,
          objectId: "0",
        };
        let r = await WXU.API.finderUserPage(payload);
        console.log("[DOWNLOADER]finderUserPage", r);
        /** @type {ChannelsObject[]} */
        const object = r.data.object || [];
        resp({
          ...r,
          payload,
        });
        return;
      }
      if (key === "key:channels:live_replay_list") {
        let payload = {
          username: data.username,
          finderUsername: currentFinderUsername() || data.username,
          lastBuffer: data.next_marker
            ? decodeURIComponent(data.next_marker)
            : "",
          needFansCount: 0,
          objectId: "0",
        };
        var r = await WXU.API3.finderLiveUserPage(payload);
        console.log("[DOWNLOADER]finderLiveUserPage", r);
        resp({
          ...r,
          payload,
        });
        return;
      }
      if (key === "key:channels:interactioned_list") {
        let payload = {
          lastBuffer: data.next_marker
            ? decodeURIComponent(data.next_marker)
            : "",
          tabFlag: data.flag ? Number(data.flag) : 7,
        };
        var r = await WXU.API4.finderGetInteractionedFeedList(payload);
        console.log("[DOWNLOADER]finderGetInteractionedFeedList", r);
        resp({
          ...r,
          payload,
        });
        return;
      }
      if (key === "key:channels:follow_list") {
        let payload = {
          finderUsername: currentFinderUsername(),
          lastBuffer: data.next_marker
            ? decodeURIComponent(data.next_marker)
            : "",
        };
        try {
          var r = await WXU.API4.finderGetFollowList(payload);
          console.log("[DOWNLOADER]finderGetFollowList", r, payload);
          resp({
            ...r,
            payload,
          });
        } catch (err) {
          resp({
            errCode: 1011,
            errMsg: err.message,
            payload,
          });
        }
        return;
      }
      if (key === "key:channels:play_history") {
        let payload = {
          finderUsername: currentFinderUsername(),
          lastBuffer: data.next_marker
            ? decodeURIComponent(data.next_marker)
            : "",
        };
        try {
          if (typeof WXU.API4.finderGetPlayHistory !== "function") {
            throw new Error("视频号观看历史接口尚未加载，请打开观看历史页面后重试");
          }
          if (!payload.finderUsername) {
            throw new Error("视频号账号信息尚未初始化，请等待主窗口加载完成后重试");
          }
          var r = await WXU.API4.finderGetPlayHistory(payload);
          console.log("[DOWNLOADER]finderGetPlayHistory", r, payload);
          resp({
            ...r,
            payload,
          });
        } catch (err) {
          resp({
            errCode: 1011,
            errMsg: err.message,
            payload,
          });
        }
        return;
      }
      if (key === "key:channels:live_profile") {
        if (!my_username) {
          var r = await WXU.API.finderInit();
          if (r.data.mainFinderUsername) {
            my_username = r.data.mainFinderUsername;
          }
        }
        var payload = {
          liveId: data.id,
          objectId: data.oid,
          finderUsername: my_username,
          scene: 2,
          objectNonceId: data.nid,
          clientStatus: {
            videoDecoderSupportMask: 1,
          },
        };
        var liveAPI = WXU.LiveAPI;
        if (!liveAPI || typeof liveAPI.joinLive !== "function") {
          resp({
            errCode: 1011,
            errMsg: "joinLive API is unavailable",
            payload,
          });
          return;
        }
        try {
          var r = await liveAPI.joinLive(payload);
          console.log("[DOWNLOADER]joinLive", r, payload);
          resp({
            ...r,
            payload,
          });
        } catch (err) {
          resp({
            errCode: 1011,
            errMsg: err.message,
            payload,
          });
        }
        return;
      }
      if (key === "key:channels:feed_profile") {
        console.log("before finderGetCommentProfile", data);
        var [err, r, payload] = await fetchFeedProfileWith(data);
        if (err) {
          resp({
            errCode: 1011,
            errMsg: err.message,
            payload: null,
          });
          return;
        }
        /** @type {MediaProfileResp} */
        var { object } = r.data;
        resp({
          ...r,
          payload,
        });
        return;
      }
      if (key === "key:channels:fetch_feed_comment_list") {
        // console.log("[DOWNLOADER]key:channels:fetch_feed_comment_list");
        if (!data.oid) {
          resp({
            errCode: 1011,
            errMsg: "missing oid",
            payload: null,
          });
          return;
        }
        if (!data.nid && !data.comment_id) {
          resp({
            errCode: 1011,
            errMsg: "missing nid or comment_id",
            payload: null,
          });
          return;
        }
        try {
          var payload = data.comment_id
            ? {
                direction: 2,
                identityScene: 2,
                objectId: data.oid,
                lastBuffer:
                  data.next_marker === "" ? undefined : data.next_marker,
                rootCommentId: data.comment_id,
              }
            : {
                finderBasereq: {
                  scene: 140,
                  ctxInfo: {
                    clientReportBuff: '{"entranceId":"1002"}',
                  },
                  objectBaseInfos: [],
                },
                objectId: data.oid,
                direction: 2,
                objectNonceId: data.nid,
                identityScene: 2,
                lastBuffer:
                  data.next_marker === "" ? undefined : data.next_marker,
                enterSessionId: String(Date.now()),
              };
          var r = await WXU.API.finderGetCommentList(payload);
          resp({
            ...r,
            payload,
          });
        } catch (err) {
          resp({
            errCode: 1011,
            errMsg: err.message,
            payload: null,
          });
        }
        return;
      }
      if (key === "key:channels:feed_share_url") {
        // console.log("[DOWNLOADER]fetchFeedShareUrl");
        if (!data.oid) {
          resp({
            errCode: 1011,
            errMsg: "missing oid",
            payload: null,
          });
          return;
        }
        var payload = {
          objectId: data.oid,
        };
        try {
          var r = await WXU.API.finderGetFeedH5Url(payload);
          resp({
            ...r,
            payload,
          });
        } catch (err) {
          resp({
            errCode: 1011,
            errMsg: err.message,
            payload,
          });
        }
        return;
      }
      if (key === "key:channels:reload") {
        console.log("[DOWNLOADER]reloading page");
        resp({
          msg: "reloading",
        });
        setTimeout(() => {
          window.location.reload();
        }, 500);
        return;
      }
      resp({
        errCode: 1000,
        errMsg: "未匹配的key",
        payload: msg,
      });
      return;
    },
  };
  return {
    state,
    methods,
  };
}

var ws_client$ = ChannelsWebsocketClient();
ws_client$.methods.connect_local_ws().catch(() => {});
