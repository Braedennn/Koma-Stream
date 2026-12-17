package com.koma.app.phone;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native image pipeline: memory cache, disk cache, background decode, tag cancellation. */
public final class Img {
  private static final LruCache<String, Bitmap> MEM = new LruCache<String, Bitmap>(12 * 1024 * 1024) {
    @Override protected int sizeOf(String key, Bitmap value) {
      return value.getByteCount();
    }
  };
  private static final ExecutorService POOL = Executors.newFixedThreadPool(4);
  private static final Handler MAIN = new Handler(Looper.getMainLooper());
  private static Context app;

  private Img() {}

  public static void init(Context c) {
    if (app == null) app = c.getApplicationContext();
  }

  public static void prefetch(final String url) {
    if (url == null || url.isEmpty() || app == null) return;
    if (MEM.get(url) != null) return;
    POOL.execute(() -> {
      try {
        Bitmap b = fromDisk(url, 0);
        if (b == null) {
          b = download(url);
          if (b != null) toDisk(url, b);
        }
        if (b != null) MEM.put(url, b);
      } catch (Exception ignored) {}
    });
  }

  public static void load(final ImageView view, final String url, final int targetWidthPx) {
    view.setTag(url == null ? "" : url);
    if (url == null || url.isEmpty()) {
      view.setImageDrawable(null);
      return;
    }
    Bitmap hit = MEM.get(url);
    if (hit != null) {
      view.setImageBitmap(hit);
      return;
    }
    view.setImageDrawable(null);
    POOL.execute(() -> {
      Bitmap b = null;
      try {
        b = fromDisk(url, targetWidthPx);
        if (b == null) {
          b = download(url);
          if (b != null) toDisk(url, b);
          if (b != null && targetWidthPx > 0 && b.getWidth() > targetWidthPx * 2) {
            int h = Math.round(b.getHeight() * (targetWidthPx * 2f / b.getWidth()));
            b = Bitmap.createScaledBitmap(b, targetWidthPx * 2, h, true);
          }
        }
        if (b != null) MEM.put(url, b);
      } catch (Exception ignored) {}
      final Bitmap out = b;
      MAIN.post(() -> {
        if (out != null && url.equals(view.getTag())) view.setImageBitmap(out);
      });
    });
  }

  private static Bitmap download(String url) throws Exception {
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
    c.setConnectTimeout(12000);
    c.setReadTimeout(20000);
    c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) Koma");
    c.setRequestProperty("Accept", "image/*,*/*;q=0.8");
    try (InputStream in = c.getInputStream()) {
      return BitmapFactory.decodeStream(in);
    } finally {
      c.disconnect();
    }
  }

  private static File fileFor(String url) {
    File dir = new File(app.getCacheDir(), "koma-img");
    if (!dir.exists()) dir.mkdirs();
    return new File(dir, Integer.toHexString(url.hashCode()) + "-" + url.length() + ".img");
  }

  private static Bitmap fromDisk(String url, int targetWidthPx) {
    if (app == null) return null;
    File f = fileFor(url);
    if (!f.isFile() || f.length() == 0) return null;
    try {
      BitmapFactory.Options bounds = new BitmapFactory.Options();
      bounds.inJustDecodeBounds = true;
      BitmapFactory.decodeFile(f.getAbsolutePath(), bounds);
      BitmapFactory.Options opts = new BitmapFactory.Options();
      if (targetWidthPx > 0 && bounds.outWidth > targetWidthPx * 2) {
        int sample = 1;
        while (bounds.outWidth / (sample * 2) >= targetWidthPx * 2) sample *= 2;
        opts.inSampleSize = sample;
      }
      return BitmapFactory.decodeFile(f.getAbsolutePath(), opts);
    } catch (Exception e) {
      return null;
    }
  }

  private static void toDisk(String url, Bitmap b) {
    if (app == null) return;
    try {
      File f = fileFor(url);
      try (FileOutputStream out = new FileOutputStream(f)) {
        b.compress(Bitmap.CompressFormat.JPEG, 86, out);
      }
    } catch (Exception ignored) {}
  }
}
