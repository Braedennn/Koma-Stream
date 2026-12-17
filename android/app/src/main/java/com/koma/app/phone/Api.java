package com.koma.app.phone;

import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Minimal JSON client for Koma's own loopback server. */
public final class Api {
  public interface Cb {
    void ok(Object value);
    void fail(String message);
  }

  private final String base;
  private final ExecutorService pool = Executors.newFixedThreadPool(4);
  private final Handler main = new Handler(Looper.getMainLooper());

  public Api(String base) {
    this.base = base;
  }

  public String base() { return base; }

  public void get(String path, Cb cb) {
    request("GET", path, null, 0, cb);
  }

  public void get(String path, int timeoutMs, Cb cb) {
    request("GET", path, null, timeoutMs, cb);
  }

  public void post(String path, JSONObject body, Cb cb) {
    request("POST", path, body, 0, cb);
  }

  private void request(final String method, final String path, final JSONObject body, final int timeoutMs,
                       final Cb cb) {
    pool.execute(() -> {
      try {
        HttpURLConnection c = (HttpURLConnection) new URL(base + path).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(Math.max(8000, timeoutMs > 0 ? timeoutMs : 12000));
        c.setReadTimeout(Math.max(12000, timeoutMs > 0 ? timeoutMs : 25000));
        c.setRequestProperty("Accept", "application/json");
        if (path.startsWith("/api/stream/watch")) {
          c.setRequestProperty("x-koma-deadline", String.valueOf(Math.max(10000, timeoutMs > 0 ? timeoutMs : 60000)));
        }
        if (method.equals("POST")) {
          c.setDoOutput(true);
          c.setRequestProperty("Content-Type", "application/json");
          c.setRequestProperty("Origin", base);
          byte[] bytes = (body == null ? "{}" : body.toString()).getBytes(StandardCharsets.UTF_8);
          try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
        }
        int status = c.getResponseCode();
        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
        String text = in == null ? "" : readAll(in);
        c.disconnect();
        Object value = text.isEmpty() ? new JSONObject() : new JSONTokener(text).nextValue();
        if (status >= 400) {
          String message = value instanceof JSONObject
              ? ((JSONObject) value).optString("error", "Request failed") : "Request failed (" + status + ")";
          main.post(() -> cb.fail(message));
          return;
        }
        main.post(() -> cb.ok(value));
      } catch (Exception e) {
        String message = e.getMessage() == null ? "The server could not be reached." : e.getMessage();
        main.post(() -> cb.fail(message));
      }
    });
  }

  public static String readAll(InputStream in) throws Exception {
    StringBuilder sb = new StringBuilder();
    try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
      char[] buf = new char[8192];
      int n;
      while ((n = r.read(buf)) > 0) sb.append(buf, 0, n);
    }
    return sb.toString();
  }
}
