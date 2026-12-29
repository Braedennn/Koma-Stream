package com.koma.app;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.Insets;
import android.media.AudioManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.speech.RecognizerIntent;
import android.util.Log;
import android.view.DisplayCutout;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.janeasystems.rn_nodejs_mobile.RNNodeJsMobileModule;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Koma on Android: start the Node runtime (which hosts the site and its
 * streaming servers on the loopback), wait for the site to answer, and show it
 * in a WebView. Everything the page does afterwards is the same as in a
 * browser — no special bridge for the core features.
 */
public class MainActivity extends Activity {

  private static WifiManager.MulticastLock roomMulticastLock;

  private WebView webView;
  private boolean immersive;
  private final AtomicBoolean downloading = new AtomicBoolean();
  private volatile boolean stopDownload;
  private FrameLayout rootLayout;
  private String pendingAuthCallback;
  private OAuthCallbackServer oauthCallbackServer;
  private VideoChromeClient videoChromeClient;
  private UpdateManager updateManager;
  private UpdatePrompt updatePrompt;
  private View customView;
  private WebChromeClient.CustomViewCallback customViewCallback;
  private volatile boolean textEntryRequested;
  private boolean serversStarted;
  private volatile int activePort;
  private boolean startupSplash = true;
  private static final int VOICE_SEARCH_REQUEST = 7001;
  private static final int SAVE_BACKUP = 7002, OPEN_BACKUP = 7003;
  private static final int BACKUP_LIMIT = 12 * 1024 * 1024;
  private String backupPayload;
  private boolean pickingBackup;
  // Accessed on the UI thread; null means no recognition request is outstanding.
  private String voiceSearchToken;

  /* The remote's keys go to the page, not to the WebView: the page knows
     what has the focus and what the pad should do with it. */
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final Runnable checkForUpdates = new Runnable() {
    @Override public void run() {
      if (activityGone() || updateManager == null) return;
      pollForUpdates();
      ui.postDelayed(this, UpdateManager.CHECK_INTERVAL_MS);
    }
  };
  private Runnable holdKey = null;
  private long lastPadKey = 0;         // when the pad was last passed on
  private static final long REPEAT_MS = 70;  // how fast a held pad walks

  /**
   * The app's own diagnosis trail: every stage lands in a file the user can
   * hand over, because "it just closes" with no error is not diagnosable from
   * the outside. Two copies - private storage and the app's external dir -
   * so either is reachable depending on what tools are available.
   */
  static void trace(Context c, String line) {
    String stamp = new java.text.SimpleDateFormat("MM-dd HH:mm:ss.SSS", java.util.Locale.US)
        .format(new java.util.Date());
    String entry = stamp + " " + line + "\n";
    try {
      OutputStream out = new FileOutputStream(new File(c.getFilesDir(), "koma-log.txt"), true);
      out.write(entry.getBytes());
      out.close();
    } catch (Exception ignored) { }
    try {
      File ext = c.getExternalFilesDir(null);
      if (ext != null) {
        OutputStream out = new FileOutputStream(new File(ext, "koma-log.txt"), true);
        out.write(entry.getBytes());
        out.close();
      }
    } catch (Exception ignored) { }
    Log.d("KomaApp", line);
  }

  static void traceThrowable(Context c, String what, Throwable e) {
    java.io.StringWriter sw = new java.io.StringWriter();
    e.printStackTrace(new java.io.PrintWriter(sw));
    trace(c, what + ": " + sw);
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    Uri initialIntent = getIntent() == null ? null : getIntent().getData();
    if (initialIntent != null && BuildConfig.APPLICATION_ID.equals(initialIntent.getScheme())) {
      pendingAuthCallback = initialIntent.toString();
    }

    // Anything that kills the process writes its trace first.
    final Thread.UncaughtExceptionHandler prior = Thread.getDefaultUncaughtExceptionHandler();
    Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
      traceThrowable(this, "uncaught exception on " + t.getName(), e);
      if (prior != null) prior.uncaughtException(t, e);
    });
    trace(this, "app opening, build " + BuildConfig.VERSION_NAME);

    // Edge to edge: the app draws under the system bars, so there are no
    // black bands at the notch or above the gesture pill - the page's own
    // background and safe-area padding own those regions.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      getWindow().setDecorFitsSystemWindows(false);
    } else {
      getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
    getWindow().setStatusBarColor(Color.TRANSPARENT);
    getWindow().setNavigationBarColor(Color.TRANSPARENT);
    if (!BuildConfig.IS_TV && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      // Android otherwise paints its own opaque scrim behind gesture navigation,
      // recreating the black band even though the navigation bar is transparent.
      getWindow().setStatusBarContrastEnforced(false);
      getWindow().setNavigationBarContrastEnforced(false);
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      WindowManager.LayoutParams lp = getWindow().getAttributes();
      lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
      getWindow().setAttributes(lp);
    }

    // A television has no status bar and no navigation bar: the picture is
    // the page, and every row the bars take is a row the video does not get.
    // The bars come back by a swipe, the way they do on a set-top box.
    requestWindowFeature(Window.FEATURE_NO_TITLE);
    // The device's media volume governs the app: the volume keys change the
    // stream the WebView plays through, so nothing ever plays at a level the
    // user did not set.
    setVolumeControlStream(AudioManager.STREAM_MUSIC);

    rootLayout = new FrameLayout(this);
    rootLayout.setBackgroundColor(Color.BLACK);
    webView = new WebView(this);
    rootLayout.addView(webView, new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    if (!BuildConfig.IS_TV) rootLayout.setOnApplyWindowInsetsListener((view, insets) -> {
      // The page stays clear of the status bar and the front camera, and fills
      // the screen in fullscreen video.
      boolean r = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R;
      int left = 0, top, right = 0;
      if (r) {
        int edges = WindowInsets.Type.statusBars() | WindowInsets.Type.displayCutout();
        Insets sides = insets.getInsets(edges | WindowInsets.Type.navigationBars());
        left = sides.left; top = insets.getInsets(edges).top; right = sides.right;
      } else {
        top = insets.getSystemWindowInsetTop();
        DisplayCutout camera = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? insets.getDisplayCutout() : null;
        if (camera != null) { left = camera.getSafeInsetLeft(); right = camera.getSafeInsetRight(); }
      }
      if (immersive) view.setPadding(0, 0, 0, 0);
      else view.setPadding(left, top, right, 0);
      // Rotating or a system dialog can bring the bars back over the video.
      if (r && immersive && insets.isVisible(WindowInsets.Type.statusBars())) applyImmersive(true);
      return insets;
    });
    setContentView(rootLayout);

    String updateApi = BuildConfig.DEBUG
        ? getIntent().getStringExtra("update_api_url") : null;
    updateManager = new UpdateManager(this, updateApi);
    updatePrompt = new UpdatePrompt(this, new UpdatePrompt.Callbacks() {
      @Override
      public void onUpdateNow(File apk, String version) {
        installUpdate(apk, version);
      }

      @Override
      public void onLater() {
        updateManager.defer();
      }

      @Override
      public void onRetry() {
        updateManager.retry();
      }
    });
    updateManager.setListener(state -> runOnUiThread(() -> onUpdateState(state)));

    // A television has no status bar and no navigation bar: the picture is
    // the page, and every row the bars take is a row the video does not get.
    // The bars come back by a swipe, the way they do on a set-top box.
    if (BuildConfig.IS_TV) applyImmersive(true);

    WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
    WebSettings s = webView.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);            // the library, progress, preferences
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setUseWideViewPort(true);
    // Overview mode shrinks the page to fit content that is wider than the
    // screen and then lets it be panned around. The layout is the app's own
    // and always fits, so the page stays at the device's width.
    s.setLoadWithOverviewMode(false);
    // Pinch and double-tap zoom are desktop-browser leftovers here: the layout
    // is the app's own, and an accidental pinch left the user panning a
    // half-zoomed page around.
    s.setSupportZoom(false);
    s.setBuiltInZoomControls(false);
    s.setDisplayZoomControls(false);
    // Phone warmth: keep the page on its own black canvas, hide the WebView's
    // native scrollbars (the site draws no scrollbar on Android), stop the
    // glow overscroll and keep the renderer at foreground priority while the
    // app is visible so scrolling is not throttled.
    s.setCacheMode(WebSettings.LOAD_DEFAULT);
    webView.setBackgroundColor(Color.BLACK);
    webView.setVerticalScrollBarEnabled(false);
    webView.setHorizontalScrollBarEnabled(false);
    webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
    }
    videoChromeClient = new VideoChromeClient();
    webView.setWebViewClient(new AccountWebViewClient());
    webView.setWebChromeClient(videoChromeClient);
    // The page reads the app's version through this - the footer then says
    // "Koma 1.7.17 - Up to date" instead of presenting the app as a web page.
    webView.addJavascriptInterface(new KomaBridge(), "KomaAndroid");
    // The desktop splash stays visible while the embedded servers boot instead
    // of leaving the viewer looking at an empty black window. Its load callback
    // starts Node, so even the runtime libraries load after the splash appears.
    webView.loadUrl("file:///android_asset/splash.html");
    trace(this, "webview ready");

    acquireRoomMulticastLock();
  }

  /** Hand the TV's application key to Node without exposing it to the page. */
  private void prepareOpenSubtitlesConfig() {
    File config = new File(getFilesDir(), "opensubtitles.json");
    try {
      if (BuildConfig.OPENSUBTITLES_API_KEY.isEmpty()) {
        if (config.exists()) config.delete();
        return;
      }
      String json = new JSONObject().put("apiKey", BuildConfig.OPENSUBTITLES_API_KEY).toString();
      FileOutputStream out = new FileOutputStream(config, false);
      out.write(json.getBytes("UTF-8"));
      out.close();
    } catch (Exception error) {
      traceThrowable(this, "could not prepare OpenSubtitles", error);
    }
  }

  private void addLanAddress(ArrayList<String> addresses, InetAddress address) {
    if (!(address instanceof Inet4Address) || !address.isSiteLocalAddress()
        || address.isLoopbackAddress() || address.isLinkLocalAddress()) return;
    String value = address.getHostAddress();
    if (!addresses.contains(value)) addresses.add(value);
  }

  /** The active local address first, with Wi-Fi before secondary or virtual interfaces. */
  private ArrayList<String> currentLanAddresses() {
    ArrayList<String> addresses = new ArrayList<>();
    try {
      android.net.ConnectivityManager connectivity =
          (android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
      android.net.Network active = connectivity == null ? null : connectivity.getActiveNetwork();
      android.net.NetworkCapabilities capabilities = active == null ? null : connectivity.getNetworkCapabilities(active);
      // A VPN's private tunnel address is not the address of the TV on the Wi-Fi.
      if (active != null && capabilities != null
          && !capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN)) {
        android.net.LinkProperties links = connectivity.getLinkProperties(active);
        if (links != null) {
          for (android.net.LinkAddress link : links.getLinkAddresses()) addLanAddress(addresses, link.getAddress());
        }
      }
    } catch (Exception ignored) { }
    try {
      for (int pass = 0; pass < 2; pass++) {
        for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
          try {
            boolean wifi = network.getName().startsWith("wlan");
            if ((pass == 0 && !wifi) || (pass == 1 && wifi)) continue;
            if (!network.isUp() || network.isLoopback() || network.isVirtual()) continue;
            for (InetAddress address : Collections.list(network.getInetAddresses())) addLanAddress(addresses, address);
          } catch (Exception ignored) { }
        }
      }
    } catch (Exception ignored) { }
    return addresses;
  }

  /** Give the temporary LAN pairing server addresses a phone can actually reach. */
  private void prepareLanAddresses() {
    File config = new File(getFilesDir(), "lan-addresses.json");
    try {
      ArrayList<String> addresses = currentLanAddresses();
      if (addresses.isEmpty()) {
        if (config.exists()) config.delete();
        return;
      }
      FileOutputStream out = new FileOutputStream(config, false);
      out.write(new JSONArray(addresses).toString().getBytes("UTF-8"));
      out.close();
      trace(this, "native LAN addresses ready: " + addresses.size());
    } catch (Exception error) {
      if (config.exists()) config.delete();
      traceThrowable(this, "could not prepare LAN addresses", error);
    }
  }

  /**
   * Start the Node runtime that hosts Koma and the AniVault streaming API.
   */
  private void startServers() {
    prepareOpenSubtitlesConfig();
    prepareLanAddresses();
    splashStatus("Starting Koma…");
    try {
      trace(this, "starting node runtime");
      // The embedded runtime survives Activity recreation. Keep its port on relaunch.
      new RNNodeJsMobileModule(getApplicationContext()).startNodeProject("main.js");
      trace(this, "node start requested, waiting for the site");
    } catch (Throwable t) {
      traceThrowable(this, "node start threw", t);
      throw t instanceof RuntimeException ? (RuntimeException) t : new RuntimeException(t);
    }
    waitForSite();
  }

  /** Android filters multicast packets from Wi-Fi unless the app holds this lock. */
  private void acquireRoomMulticastLock() {
    try {
      WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
      if (wifi == null) return;
      roomMulticastLock = wifi.createMulticastLock("koma-room");
      roomMulticastLock.setReferenceCounted(false);
      roomMulticastLock.acquire();
    } catch (Exception ignored) { }
  }

  /** Update the shared desktop/Android splash while the site is still booting. */
  private void splashStatus(final String text) {
    runOnUiThread(new Runnable() {
      @Override
      public void run() {
        if (webView == null) return;
        String script = "if (typeof window.setStatus === 'function') window.setStatus("
            + JSONObject.quote(text) + ");";
        webView.evaluateJavascript(script, null);
      }
    });
  }

  /** Poll the site until the servers answer, then load it. */
  private void waitForSite() {
    new Thread(new Runnable() {
      @Override
      public void run() {
        for (int i = 0; i < 120; i++) { // a minute: the first asset copy takes a moment
          int port = sitePort();
          if (port > 0 && KomaCore.ready(port)) {
            activePort = port;
            final int p = port;
            runOnUiThread(new Runnable() {
              @Override
              public void run() {
                if (webView == null) return;
                trace(MainActivity.this, "loading the site in the webview");
                splashStatus("Almost ready…");
                // The television app opens the site in television mode, so the
                // layout and the remote's navigation are the television's.
                String callback = pendingAuthCallback;
                pendingAuthCallback = null;
                if (callback != null) handleAuthCallback(callback);
                else webView.loadUrl("http://127.0.0.1:" + p + (BuildConfig.IS_TV ? "/?tv=1" : "/"));
              }
            });
            return;
          }
          try { Thread.sleep(500); } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return;
          }
        }
        trace(MainActivity.this, "the site never answered after a minute");
        splashStatus("Koma didn't start. Check the app's diagnostic log.");
      }
    }).start();
  }

  /**
   * The port the site took. The phone app and the television app can be
   * installed side by side, so they cannot both have 4180: the Node runtime
   * picks the first free pair and writes the port down here.
   */
  private int sitePort() {
    File f = new File(getFilesDir(), "koma-site.port");
    if (!f.exists()) return 0;
    try (BufferedReader r = new BufferedReader(new InputStreamReader(new java.io.FileInputStream(f)))) {
      String line = r.readLine();
      int p = Integer.parseInt(line.trim());
      return p > 0 ? p : 0;
    } catch (Exception e) {
      return 0;
    }
  }

  /** Shows or refreshes the native update confirmation when there is one to show. */
  private void onUpdateState(UpdateManager.State state) {
    if (activityGone() || updatePrompt == null) return;
    if (state.kind == UpdateManager.Kind.UP_TO_DATE) {
      if (updatePrompt.isShowing()) updatePrompt.dismiss();
      return;
    }
    if (updatePrompt.isShowing()) {
      updatePrompt.show(state);
      return;
    }
    if (!state.actionable()) return;
    if (!updateManager.shouldShowPrompt(state, onWatchPage())) return;
    updatePrompt.show(state);
  }

  /** An open update card is left alone; one that had to wait gets another chance. */
  private void pollForUpdates() {
    if (updateManager == null || updatePrompt == null || updatePrompt.isShowing()) return;
    onUpdateState(updateManager.state());
    updateManager.poll();
  }

  private boolean onWatchPage() {
    String url = webView == null ? null : webView.getUrl();
    String path = url == null ? null : Uri.parse(url).getPath();
    return path != null && path.startsWith("/watch/");
  }

  private boolean activityGone() {
    return isFinishing() || isDestroyed();
  }

  /** Validates once more, then hands the APK to Android's own installer. */
  private void installUpdate(File apk, String version) {
    if (activityGone()) return;
    UpdateInstaller.Result result = UpdateInstaller.install(this, apk, version);
    if (result.needsInstallPermission) {
      updatePrompt.setPermissionMessage(result.error);
    } else if (!result.error.isEmpty()) {
      updatePrompt.setInstallError(result.error);
    } else {
      updatePrompt.dismissAfterInstall();
    }
  }

  private Intent voiceSearchIntent() {
    return new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
  }

  private boolean voiceSearchAvailable() {
    try {
      return voiceSearchIntent().resolveActivity(getPackageManager()) != null;
    } catch (Exception e) {
      return false;
    }
  }

  /** Launch on the UI thread, where activity results and their token are owned. */
  private void launchVoiceSearch(String token) {
    if (activityGone()) return;
    if (voiceSearchToken != null) {
      dispatchVoiceSearch(token, "", "busy");
      return;
    }
    voiceSearchToken = token;
    if (!voiceSearchAvailable()) {
      finishVoiceSearch("", "unavailable");
      return;
    }
    try {
      startActivityForResult(voiceSearchIntent(), VOICE_SEARCH_REQUEST);
    } catch (Exception e) {
      finishVoiceSearch("", "launch_failed");
    }
  }

  private void dispatchVoiceSearch(String token, String text, String error) {
    if (token == null || token.isEmpty()) return;
    try {
      JSONObject detail = new JSONObject()
          .put("token", token)
          .put("text", text)
          .put("error", error);
      final String js = "window.dispatchEvent(new CustomEvent('koma:tv-voice',{detail:"
          + detail.toString() + "}));";
      runOnUiThread(new Runnable() {
        @Override
        public void run() {
          if (webView != null) webView.evaluateJavascript(js, null);
        }
      });
    } catch (Exception ignored) { }
  }

  private void finishVoiceSearch(String text, String error) {
    String token = voiceSearchToken;
    if (token == null) return;
    voiceSearchToken = null;
    dispatchVoiceSearch(token, text, error);
  }

  private void downloadEvent(String json) {
    runOnUiThread(() -> {
      if (onKomaPage()) webView.evaluateJavascript("window.__komaDownload&&window.__komaDownload(" + json + ")", null);
    });
  }

  private long freeSpace() {
    File folder = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
    return folder == null ? Long.MAX_VALUE : folder.getUsableSpace();
  }

  /** Android 10 keeps an app from opening its own files in the shared folder, and Koma plays them from there. */
  private static final boolean SHARED_DOWNLOADS = Build.VERSION.SDK_INT > Build.VERSION_CODES.Q;

  /** Returns where the file ended up: the system may add a number to the name. */
  private String saveDownload(String url, String name) throws Exception {
    boolean shared = SHARED_DOWNLOADS;
    Uri entry = null;
    File file = null;
    HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
    try {
      connection.setReadTimeout(180000);
      if (connection.getResponseCode() != 200) throw new java.io.IOException("status " + connection.getResponseCode());
      OutputStream output;
      if (shared) {
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(name.lastIndexOf('.') + 1));
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, type == null ? "application/octet-stream" : type);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Koma");
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        entry = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        output = entry == null ? null : getContentResolver().openOutputStream(entry);
      } else {
        // Older Android would need a storage permission for the shared folder.
        file = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name);
        output = new FileOutputStream(file);
      }
      if (output == null) throw new java.io.IOException("no place to save the file");
      try (OutputStream out = output; InputStream in = connection.getInputStream()) {
        byte[] buffer = new byte[65536];
        long total = 0, told = 0;
        for (int n; (n = in.read(buffer)) > 0; ) {
          if (stopDownload) throw new java.io.InterruptedIOException("stopped");
          out.write(buffer, 0, n);
          total += n;
          if (total - told >= 5_000_000) {
            told = total;
            downloadEvent("{\"mb\":" + total / 1_000_000 + ",\"free\":" + freeSpace() + "}");
          }
        }
      }
      if (shared) {
        ContentValues ready = new ContentValues();
        ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
        getContentResolver().update(entry, ready, null, null);
        try (android.database.Cursor row = getContentResolver().query(entry, new String[] {MediaStore.MediaColumns.DATA}, null, null, null)) {
          return row != null && row.moveToFirst() ? row.getString(0) : null;
        }
      }
      return file.getPath();
    } catch (Exception e) {
      // Half an episode is no use to anyone, and it takes up space.
      if (entry != null) getContentResolver().delete(entry, null, null);
      if (file != null) file.delete();
      throw e;
    } finally {
      connection.disconnect();
    }
  }

  /** The version, read by the page: the footer reports the app, not "web". */
  private class KomaBridge {
    @JavascriptInterface
    public void pickBackup(String payload) {
      if (BuildConfig.IS_TV) return;
      runOnUiThread(() -> {
        if (!onKomaPage() || pickingBackup) return;
        boolean save = payload != null && !payload.isEmpty();
        if (save && payload.length() > BACKUP_LIMIT) {
          finishBackup(null, "The backup is too large.");
          return;
        }
        Intent intent = new Intent(save ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        if (save) intent.putExtra(Intent.EXTRA_TITLE, "Koma-backup.json");
        pickingBackup = true;
        backupPayload = payload;
        try { startActivityForResult(intent, save ? SAVE_BACKUP : OPEN_BACKUP); }
        catch (RuntimeException e) { finishBackup(null, "The Android file picker is unavailable."); }
      });
    }

    /** Saves [[path, name], ...] from Koma's own server, one episode at a time. */
    @JavascriptInterface
    public boolean download(String input) {
      if (BuildConfig.IS_TV || activePort <= 0 || !downloading.compareAndSet(false, true)) return false;
      final int port = activePort;
      stopDownload = false;
      new Thread(() -> {
        String event;
        try {
          JSONArray files = new JSONArray(input), saved = new JSONArray();
          for (int i = 0; i < files.length(); i++) {
            String path = files.getJSONArray(i).getString(0);
            if (!path.startsWith("/api/download/")) throw new IllegalArgumentException("Unexpected download path");
            try {
              String place = saveDownload("http://127.0.0.1:" + port + path, new File(files.getJSONArray(i).getString(1)).getName());
              if (place != null) saved.put(place);
            } catch (Exception e) {
              if (i == 0) throw e; // the video is what was asked for; it is still good without its subtitles
              trace(MainActivity.this, "subtitles not saved: " + e);
            }
          }
          event = new JSONObject().put("done", SHARED_DOWNLOADS ? "Downloads/Koma" : "Android/data/" + getPackageName() + "/files/Download")
              .put("files", saved).toString();
        } catch (Exception e) {
          trace(MainActivity.this, "download failed: " + e);
          event = "{\"error\":\"The download stopped. Check your connection, then try again.\",\"full\":" + (freeSpace() < 20_000_000) + "}";
        }
        downloading.set(false); // first, as the page answers by asking for the next episode
        downloadEvent(event);
      }, "koma-download").start();
      return true;
    }

    @JavascriptInterface
    public void stopDownload() {
      stopDownload = true;
    }

    @JavascriptInterface
    public String render(String input) {
      if (input == null || input.length() > 4000000) return null;
      return KomaCore.render(input, BuildConfig.IS_TV);
    }

    @JavascriptInterface
    public String episodeIndex(String input) {
      if (input == null || input.length() > 4000000) return null;
      return KomaCore.episodeIndex(input);
    }

    @JavascriptInterface
    public String version() {
      try {
        return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
      } catch (Exception e) {
        return "";
      }
    }

    /** The installed version and the native updater's current state. */
    @JavascriptInterface
    public String updateStatus() {
      try {
        return updateManager.statusJson().toString();
      } catch (Exception e) {
        return "{\"current\":\"\",\"latest\":\"\",\"outdated\":false,\"state\":\"idle\"}";
      }
    }

    /** Ask GitHub for a new release now, even when the periodic check is quiet. */
    @JavascriptInterface
    public boolean updateCheck() {
      if (updateManager == null) return false;
      updateManager.check();
      return true;
    }

    /** Bring back a downloaded update after the viewer chose Later. */
    @JavascriptInterface
    public boolean updateShow() {
      if (updateManager == null) return false;
      updateManager.requestPrompt();
      return true;
    }

    /** Dismiss the native update card without installing anything. */
    @JavascriptInterface
    public boolean updateCancel() {
      runOnUiThread(() -> {
        if (activityGone()) return;
        if (updateManager != null) updateManager.defer();
        if (updatePrompt != null) updatePrompt.dismissAsLater();
      });
      return true;
    }

    /** Is this the television build? The page asks before it draws. */
    @JavascriptInterface
    public boolean isTv() {
      return BuildConfig.IS_TV;
    }

    /** Keeps the phone serving video while a TV plays it. */
    @JavascriptInterface
    public void casting(boolean on) {
      runOnUiThread(() -> {
        Intent service = new Intent(MainActivity.this, CastService.class);
        if (!on) stopService(service);
        else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(service);
        else startService(service);
      });
    }

    /** Refresh the address for every QR attempt; startup's address may be stale. */
    @JavascriptInterface
    public String lanAddress() {
      ArrayList<String> addresses = currentLanAddresses();
      return addresses.isEmpty() ? "" : addresses.get(0);
    }

    /** Whether the system has a speech recognition activity for the TV search. */
    @JavascriptInterface
    public boolean canVoiceSearch() {
      return voiceSearchAvailable();
    }

    /** Queue one system speech request; failures arrive as koma:tv-voice. */
    @JavascriptInterface
    public boolean startVoiceSearch(final String token) {
      final String requestToken = token == null ? "" : token;
      if (requestToken.isEmpty()) return false;
      try {
        // JavascriptInterface runs on WebView's bridge thread. Never wait for
        // the UI thread here: the WebView is waiting for this return value.
        runOnUiThread(() -> launchVoiceSearch(requestToken));
        return true;
      } catch (Exception e) {
        return false;
      }
    }

    /**
     * Give the video the whole screen: the system bars go away and the page
     * gets every pixel of the display.
     */
    @JavascriptInterface
    public void immersive(final boolean on) {
      runOnUiThread(new Runnable() {
        @Override
        public void run() {
          applyImmersive(on);
        }
      });
    }

    /**
     * Leave the app. The remote's back button asks for this when the page
     * has nowhere left to go back to.
     */
    @JavascriptInterface
    public void exit() {
      runOnUiThread(new Runnable() {
        @Override
        public void run() {
          finish();
        }
      });
    }

    /**
     * Show or put away the soft keyboard.
     *
     * A television has no keyboard of its own, so the search screen asks the
     * system for one when the field takes the focus, and puts it away when
     * the search is over.
     */
    @JavascriptInterface
    public void setTextEntry(final boolean on) {
      textEntryRequested = on;
      runOnUiThread(new Runnable() {
        @Override
        public void run() {
          try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm == null) return;
            if (on) {
              // A focused HTML field supplies the input connection, but TV
              // builds of Gboard can ignore an implicit request made while a
              // dialog opens. Restart that connection and explicitly show the
              // IME; the same request also works when the field is clicked
              // after the keyboard has been dismissed.
              // Re-focusing an already focused WebView makes Chromium move
              // the page focus away from the HTML input. Keep the text editor
              // intact; only recover native focus when another view owns it.
              if (!webView.hasFocus()) webView.requestFocus();
              imm.restartInput(webView);
              boolean shown = imm.showSoftInput(webView, InputMethodManager.SHOW_FORCED);
              if (!shown) Log.w("Koma", "the television keyboard could not be shown");
            } else {
              imm.hideSoftInputFromWindow(webView.getWindowToken(), 0);
            }
          } catch (Exception e) {
            Log.w("Koma", "text entry: " + e);
          }
        }
      });
    }
  }

  @Override
  public void onWindowFocusChanged(boolean focused) {
    super.onWindowFocusChanged(focused);
    if (focused && immersive) applyImmersive(true);
  }

  /** Hide or show the system bars around the app. */
  private void applyImmersive(boolean on) {
    // A television has no bars of its own: they stay out of the way for
    // good, whether the picture is full screen or not.
    if (BuildConfig.IS_TV && !on) return;
    if (immersive != on) {
      immersive = on;
      rootLayout.requestApplyInsets();
      // Fullscreen video lies sideways, also with the rotation lock on.
      if (!BuildConfig.IS_TV) setRequestedOrientation(on
          ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }
    View decor = getWindow().getDecorView();
    if (on) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        WindowInsetsController c = getWindow().getInsetsController();
        if (c != null) {
          c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
          c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }
      } else {
        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
      }
    } else {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        WindowInsetsController c = getWindow().getInsetsController();
        if (c != null) c.show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
      } else {
        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
      }
    }
  }

  /* ---------- the remote ---------- */

  private boolean isPad(int keyCode) {
    return keyCode == KeyEvent.KEYCODE_DPAD_UP || keyCode == KeyEvent.KEYCODE_DPAD_DOWN
        || keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT;
  }

  /** Hand a key to the page. */
  private void sendKey(String name) {
    final String js = "window.__komaTv && window.__komaTv.key(" + JSONObject.quote(name) + ")";
    runOnUiThread(new Runnable() {
      @Override
      public void run() {
        if (webView != null) webView.evaluateJavascript(js, null);
      }
    });
  }

  /**
   * The remote belongs to the page.
   *
   * The key is taken here, before the WebView ever sees it. A WebView that
   * gets the pad itself moves its own focus (and wraps round to the top of
   * the page), scrolls a little at a time, opens drop-downs and presses
   * buttons - none of which is what a television is for. The page knows what
   * has the focus and what the pad should do with it, so the page is told.
   */
  @Override
  public boolean dispatchKeyEvent(KeyEvent event) {
    if (!BuildConfig.IS_TV) return super.dispatchKeyEvent(event);
    int code = event.getKeyCode();
    // Gboard's Search/Enter action must reach the HTML form. It is not the
    // remote's Center button, whose DPAD_CENTER event remains owned by the
    // television navigator even while a text field is active.
    if (textEntryRequested && (code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER)) {
      return super.dispatchKeyEvent(event);
    }
    String name = KomaCore.remote(code, textEntryRequested);
    if (name == null) return super.dispatchKeyEvent(event);

    int action = event.getAction();
    if (action == KeyEvent.ACTION_DOWN) {
      // A held-down pad walks along the row: the repeats of the key are
      // the viewer saying "keep going". They come thick and fast, so they
      // are spaced out a little before the page is told.
      if (isPad(code)) {
        long now = android.os.SystemClock.uptimeMillis();
        if (event.getRepeatCount() == 0) {
          sendKey(name);
          lastPadKey = now;
        } else if (now - lastPadKey >= REPEAT_MS) {
          sendKey(name);
          lastPadKey = now;
        }
        return true;
      }
      // A held-down centre button opens the card's menu; a short press opens
      // the card. The page tells the two apart by the order they arrive in.
      if ("center".equals(name)) {
        if (event.getRepeatCount() == 0) {
          holdKey = new Runnable() {
            @Override
            public void run() {
              holdKey = null;
              sendKey("hold");
            }
          };
          ui.postDelayed(holdKey, 600);
        }
        return true;
      }
      if (event.getRepeatCount() == 0) sendKey(name);
      return true;
    }
    if (action == KeyEvent.ACTION_UP) {
      if ("center".equals(name)) {
        if (holdKey != null) {
          ui.removeCallbacks(holdKey);
          holdKey = null;
        }
        // The release is always sent. After a long press the page has already
        // opened the card menu; it uses this release to ignore that one
        // activation without swallowing the viewer's next press.
        sendKey("center");
      }
      return true;
    }
    return true;
  }

  private void openAccountAuth(String url) {
    try {
      stopOAuthCallbackServer();
      oauthCallbackServer = OAuthCallbackServer.start(4000);
      if (oauthCallbackServer == null) {
        webView.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('koma:sync-error',{detail:'The sign-in callback could not start. Close any app using port 4000 and try again.'}))",
          null);
        return;
      }

      Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
      intent.addCategory(Intent.CATEGORY_BROWSABLE);
      // Some video players claim every web link. Sign-in belongs in a browser.
      Intent browser = new Intent(intent);
      browser.setSelector(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER));
      try { startActivity(browser); }
      catch (android.content.ActivityNotFoundException noBrowser) { startActivity(intent); }
    } catch (Exception error) {
      stopOAuthCallbackServer();
      traceThrowable(this, "could not open account sign-in", error);
    }
  }

  private void stopOAuthCallbackServer() {
    if (oauthCallbackServer != null) {
      oauthCallbackServer.stop();
      oauthCallbackServer = null;
    }
  }

  private void handleAuthCallback(String value) {
    if (activityGone()) return;
    stopOAuthCallbackServer();
    Uri uri;
    try { uri = Uri.parse(value); }
    catch (Exception error) { traceThrowable(this, "bad account callback", error); return; }
    if (!BuildConfig.APPLICATION_ID.equals(uri.getScheme()) || !"auth".equals(uri.getHost())) return;
    String name = uri.getPathSegments().isEmpty() ? "" : uri.getPathSegments().get(0);
    if (!"anilist".equals(name) && !"myanimelist".equals(name)) return;

    int port = sitePort();
    if (port <= 0) {
      pendingAuthCallback = value;
      return;
    }
    StringBuilder query = new StringBuilder();
    if (BuildConfig.IS_TV) query.append("tv=1");
    String callbackQuery = uri.getEncodedQuery();
    if (callbackQuery != null && !callbackQuery.isEmpty()) {
      if (query.length() > 0) query.append('&');
      query.append(callbackQuery);
    }
    StringBuilder local = new StringBuilder("http://127.0.0.1:").append(port).append("/auth/").append(name);
    if (query.length() > 0) local.append('?').append(query);
    String fragment = uri.getEncodedFragment();
    if (fragment != null && !fragment.isEmpty()) local.append('#').append(fragment);
    webView.loadUrl(local.toString());
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    Uri uri = intent == null ? null : intent.getData();
    if (uri != null && BuildConfig.APPLICATION_ID.equals(uri.getScheme())) handleAuthCallback(uri.toString());
  }

  private class AccountWebViewClient extends WebViewClient {
    @Override
    public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
      Uri uri = request.getUrl();
      if (!"GET".equals(request.getMethod()) || !"127.0.0.1".equals(uri.getHost())
          || uri.getPort() != activePort || activePort == 0) return null;
      // Stream binary media directly, without a JNI copy of each video segment.
      String path = uri.getPath();
      if (path == null || (path.startsWith("/api/") && !path.equals("/api/stream/watch"))) return null;
      return KomaCore.request(uri.toString(), activePort, BuildConfig.IS_TV);
    }

    @Override
    public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
      super.doUpdateVisitedHistory(view, url, isReload);
      // An update that waited for the episode to end is offered on leaving the watch page.
      if (updateManager != null && updatePrompt != null && !updatePrompt.isShowing()) {
        onUpdateState(updateManager.state());
      }
    }

    @Override
    public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
      super.onPageStarted(view, url, favicon);
      if (immersive) applyImmersive(false); // the player that asked for the whole screen went with its page
    }

    @Override
    public void onPageFinished(WebView view, String url) {
      super.onPageFinished(view, url);
      if ("file:///android_asset/splash.html".equals(url)) {
        if (!serversStarted) {
          serversStarted = true;
          // Let the finished splash reach the screen before loading libnode.
          view.postDelayed(() -> startServers(), 50);
        }
        return;
      }
      if (startupSplash) {
        startupSplash = false;
        // The splash is boot feedback, not a page in the viewer's Back history.
        view.clearHistory();
      }
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      String url = request.getUrl() == null ? "" : request.getUrl().toString();
      if (url.startsWith(BuildConfig.APPLICATION_ID + "://auth/")) {
        handleAuthCallback(url);
        return true;
      }
      if (url.startsWith("https://anilist.co/api/v2/oauth/authorize")
          || url.startsWith("https://myanimelist.net/v1/oauth2/authorize")) {
        openAccountAuth(url);
        return true;
      }
      return false;
    }
  }
  /** Fullscreen video: the player's own button hands the view over here. */
  private class VideoChromeClient extends WebChromeClient {    @Override
    public void onShowCustomView(View view, CustomViewCallback callback) {
      if (customView != null) { callback.onCustomViewHidden(); return; }
      customView = view;
      customViewCallback = callback;
      webView.setVisibility(View.GONE);
      rootLayout.addView(view, new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    @Override
    public void onHideCustomView() {
      if (customView == null) return;
      rootLayout.removeView(customView);
      customView = null;
      webView.setVisibility(View.VISIBLE);
      if (customViewCallback != null) {
        customViewCallback.onCustomViewHidden();
        customViewCallback = null;
      }
    }
  }

  /** Until when a back press counts as a swipe from the left edge, by the latest touch. */
  private long leftSwipeUntil;
  private float touchedX;

  @Override
  public boolean dispatchTouchEvent(MotionEvent event) {
    int action = event.getActionMasked();
    float dp = getResources().getDisplayMetrics().density;
    if (action == MotionEvent.ACTION_DOWN) {
      touchedX = event.getX();
      leftSwipeUntil = touchedX < 48 * dp ? Long.MAX_VALUE : 0;
    } else if (action == MotionEvent.ACTION_UP && leftSwipeUntil != 0) {
      // Android cancels the touches it takes, but on a slow phone its back press comes after the whole swipe.
      leftSwipeUntil = event.getX() - touchedX > 24 * dp ? SystemClock.uptimeMillis() + 1500 : 0;
    }
    return super.dispatchTouchEvent(event);
  }

  @Override
  public void onBackPressed() {
    boolean menu = !BuildConfig.IS_TV && SystemClock.uptimeMillis() < leftSwipeUntil;
    leftSwipeUntil = 0;
    if (updatePrompt != null && updatePrompt.isShowing()) {
      updateManager.defer();
      updatePrompt.dismissAsLater();
      return;
    }
    // Fullscreen video first, then the page's own panels: the page is asked
    // whether it wants the back button - an open drawer or panel takes it -
    // and only then does the app go back.
    if (customView != null) {
      videoChromeClient.onHideCustomView();
      return;
    }
    webView.evaluateJavascript(
        "(function(){try{return !!((" + menu + " && window.__komaMenu && window.__komaMenu())"
            + " || (window.__komaBack && window.__komaBack()));}catch(e){return false;}})()",
        value -> {
          if ("true".equals(value)) return;
          if (webView.canGoBack()) webView.goBack();
          // Kept in the background, a phone does not start with the splash again.
          else if (BuildConfig.IS_TV || !moveTaskToBack(false)) MainActivity.super.onBackPressed();
        });
  }

  private boolean onKomaPage() {
    if (activityGone() || webView == null || activePort <= 0) return false;
    String url = webView.getUrl();
    return url != null && url.startsWith("http://127.0.0.1:" + activePort + "/");
  }

  private void finishBackup(String payload, String error) {
    runOnUiThread(() -> {
      pickingBackup = false;
      backupPayload = null;
      if (!onKomaPage()) return;
      webView.evaluateJavascript("window.komaBackupResult?.(" + JSONObject.quote(payload == null ? "" : payload)
          + "," + JSONObject.quote(error == null ? "" : error) + ")", null);
    });
  }

  private void transferBackup(Uri uri, String payload) {
    try {
      if (!"content".equals(uri.getScheme())) throw new java.io.IOException();
      if (payload != null) {
        byte[] bytes = payload.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        if (bytes.length > BACKUP_LIMIT) throw new java.io.IOException();
        try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) { out.write(bytes); }
        finishBackup(null, null);
      } else {
        try (java.io.InputStream in = getContentResolver().openInputStream(uri)) {
          java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
          byte[] buffer = new byte[16384];
          int n;
          while ((n = in.read(buffer)) != -1) {
            if (bytes.size() + n > BACKUP_LIMIT) throw new java.io.IOException();
            bytes.write(buffer, 0, n);
          }
          JSONObject backup = new JSONObject(bytes.toString("UTF-8"));
          if (!"koma".equals(backup.optString("app")) || !"local-data".equals(backup.optString("kind"))
              || backup.optJSONObject("keys") == null || backup.optInt("version") != 1) throw new java.io.IOException();
          finishBackup(backup.toString(), null);
        }
      }
    } catch (Exception error) { finishBackup(null, "Could not read or write this Koma backup."); }
  }

  @Override
  protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    super.onActivityResult(requestCode, resultCode, data);
    if (requestCode == SAVE_BACKUP || requestCode == OPEN_BACKUP) {
      if (!pickingBackup) return;
      Uri uri = data == null ? null : data.getData();
      if (resultCode != RESULT_OK || uri == null) finishBackup(null, "canceled");
      else {
        String payload = requestCode == SAVE_BACKUP ? backupPayload : null;
        new Thread(() -> transferBackup(uri, payload), "Koma backup").start();
      }
      return;
    }
    if (requestCode != VOICE_SEARCH_REQUEST || voiceSearchToken == null) return;

    String text = "";
    String error = "";
    if (resultCode == RESULT_OK) {
      try {
        ArrayList<String> results = data == null
            ? null : data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (results != null && !results.isEmpty() && results.get(0) != null
            && !results.get(0).trim().isEmpty()) {
          text = results.get(0);
        } else {
          error = "no_result";
        }
      } catch (Exception e) {
        error = "no_result";
      }
    } else if (resultCode == RESULT_CANCELED) {
      error = "cancelled";
    } else {
      error = "recognition_failed";
    }
    finishVoiceSearch(text, error);
  }

  @Override
  protected void onPause() {
    ui.removeCallbacks(checkForUpdates);
    super.onPause();
    if (!CastService.running) webView.onPause(); // the controls of the TV run in the page
  }

  @Override
  protected void onResume() {
    super.onResume();
    webView.onResume();
    pollForUpdates();
    ui.postDelayed(checkForUpdates, UpdateManager.CHECK_INTERVAL_MS);
  }

  @Override
  protected void onDestroy() {
    // The Node servers keep running with the app process; the WebView goes.
    voiceSearchToken = null;
    stopOAuthCallbackServer();
    if (updatePrompt != null) {
      updatePrompt.dismissAsLater();
      updatePrompt = null;
    }
    if (updateManager != null) updateManager.shutdown();
    if (roomMulticastLock != null && roomMulticastLock.isHeld()) {
      try { roomMulticastLock.release(); } catch (Exception ignored) { }
      roomMulticastLock = null;
    }
    if (webView != null) {
      webView.loadUrl("about:blank");
      webView.destroy();
      webView = null;
    }
    super.onDestroy();
  }
}
