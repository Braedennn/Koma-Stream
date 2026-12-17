package com.koma.app;

import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.Map;

/** WebView adapter for the native Rust application. */
public final class KomaCore extends WebResourceResponse {
  static { System.loadLibrary("koma_android"); }

  public static native boolean ready(int port);
  public static native KomaCore request(String url, int port, boolean tv);
  public static native String episodeIndex(String data);
  public static native String render(String data, boolean tv);
  public static native String remote(int code, boolean editing);

  private KomaCore(int status, String mime, byte[] body) {
    super(mime, mime.startsWith("image/") ? null : "UTF-8", status,
        status == 200 ? "OK" : "Stream unavailable", headers(mime), new ByteArrayInputStream(body));
  }

  private static Map<String,String> headers(String mime) {
    Map<String,String> headers = new HashMap<>();
    headers.put("Cache-Control", "no-store");
    headers.put("X-Content-Type-Options", "nosniff");
    headers.put("Referrer-Policy", "strict-origin-when-cross-origin");
    if ("text/html".equals(mime)) {
      headers.put("X-Frame-Options", "SAMEORIGIN");
      headers.put("Content-Security-Policy",
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
          + "font-src https://fonts.gstatic.com; img-src 'self' data: https:; "
          + "connect-src 'self' http://*:* https://graphql.anilist.co https://api.github.com; "
          + "media-src 'self' blob:; worker-src 'self' blob:; frame-src https:; base-uri 'self'; form-action 'self'");
    }
    return headers;
  }
}
