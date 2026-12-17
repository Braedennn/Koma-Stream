package com.koma.app.phone;

import com.koma.app.R;

import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Root of the native phone UI: header, drawer, navigation stack and shared dialogs. */
public final class PhoneApp {
  public interface Screen {
    View build();
    default void onShown() {}
    default void onLeave() {}
    default boolean onBack() { return false; }
    default void onInsets() {}
    default void onFullscreenChanged(boolean fullscreen) {}
  }

  private static final class Entry {
    final String route;
    final Screen screen;
    final View view;
    Entry(String route, Screen screen, View view) { this.route = route; this.screen = screen; this.view = view; }
  }

  public final Activity activity;
  public final Store store;
  public final Api api;
  public final FrameLayout root;
  private final LinearLayout main;
  private final LinearLayout headerShell;
  private final LinearLayout header;
  public final FrameLayout content;
  private final ArrayList<Entry> stack = new ArrayList<>();
  private FrameLayout drawerHost;
  private int topInset;
  public int bottomInset;
  private boolean fullscreen;
  private Entry current;
  private Dialog webDialog;
  private android.webkit.WebView webOverlay;
  private com.koma.app.OAuthCallbackServer oauthServer;

  public PhoneApp(Activity activity, int port) {
    this.activity = activity;
    this.store = new Store(activity);
    this.api = new Api("http://127.0.0.1:" + port);
    Img.init(activity);
    Context c = activity;

    root = new FrameLayout(c);
    root.setBackgroundColor(Theme.BG);
    main = new LinearLayout(c);
    main.setOrientation(LinearLayout.VERTICAL);
    main.setBackgroundColor(Theme.BG);
    root.addView(main, new FrameLayout.LayoutParams(-1, -1));

    headerShell = new LinearLayout(c);
    headerShell.setOrientation(LinearLayout.VERTICAL);
    headerShell.setBackgroundColor(Theme.BG);
    header = new LinearLayout(c);
    header.setOrientation(LinearLayout.HORIZONTAL);
    header.setGravity(Gravity.CENTER_VERTICAL);
    header.setPadding(Theme.dp(c, 16), 0, Theme.dp(c, 16), 0);
    headerShell.addView(header, new LinearLayout.LayoutParams(-1, Theme.dp(c, 58)));
    View hairline = new View(c);
    hairline.setBackgroundColor(Theme.LINE);
    headerShell.addView(hairline, new LinearLayout.LayoutParams(-1, Math.max(1, Theme.dp(c, 0.5f))));
    main.addView(headerShell, new LinearLayout.LayoutParams(-1, -2));

    content = new FrameLayout(c);
    content.setBackgroundColor(Theme.BG);
    main.addView(content, new LinearLayout.LayoutParams(-1, 0, 1f));

    buildHeader();
    attachInsets();
  }

  private void buildHeader() {
    Context c = activity;
    header.removeAllViews();
    Theme.FrameIcon menu = Theme.iconButton(c, R.drawable.ic_k_menu, 36, 17, Theme.BG1, Theme.LINE, Theme.TEXT, v -> openDrawer());
    header.addView(menu);
    header.addView(Theme.hspacer(c, 8));

    Theme.FrameIcon logo = new Theme.FrameIcon(c);
    logo.setBackground(Theme.round(Theme.PRIMARY, 10, c));
    logo.addView(Theme.iconNoLp(c, R.drawable.ic_k_play, 14, Theme.PRIMARY_FG),
        new FrameLayout.LayoutParams(Theme.dp(c, 14), Theme.dp(c, 14), Gravity.CENTER));
    logo.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 36), Theme.dp(c, 36)));
    logo.setOnClickListener(v -> openHome());
    header.addView(logo);
    header.addView(Theme.hspacer(c, 8));

    LinearLayout search = Theme.row(c);
    search.setBackground(Theme.roundStroke(Theme.BG1, 12, Theme.LINE, 1, c));
    search.setPadding(Theme.dp(c, 10), 0, Theme.dp(c, 10), 0);
    search.setLayoutParams(new LinearLayout.LayoutParams(0, Theme.dp(c, 36), 1f));
    search.addView(Theme.iconNoLp(c, R.drawable.ic_k_search, 15, Theme.TEXT2));
    TextView hint = Theme.medium(c, "Search anime", 13f, Theme.TEXT2);
    LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(-2, -2);
    hlp.setMargins(Theme.dp(c, 8), 0, 0, 0);
    search.addView(hint, hlp);
    search.setOnClickListener(v -> openBrowse("focus=1"));
    header.addView(search);
    header.addView(Theme.hspacer(c, 8));

    Theme.FrameIcon discord = Theme.iconButton(c, R.drawable.ic_k_discord, 36, 17, Theme.BG1, Theme.LINE, Theme.TEXT,
        v -> openExternal("https://discord.gg/koma"));
    header.addView(discord);
    header.addView(Theme.hspacer(c, 5));

    Theme.FrameIcon gear = Theme.iconButton(c, R.drawable.ic_k_gear, 36, 17, Theme.BG1, Theme.LINE, Theme.TEXT,
        v -> openSettings());
    header.addView(gear);
  }

  private void attachInsets() {
    root.setOnApplyWindowInsetsListener((v, insets) -> {
      int top, bottom;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
        top = bars.top;
        bottom = bars.bottom;
      } else {
        top = insets.getSystemWindowInsetTop();
        bottom = insets.getSystemWindowInsetBottom();
      }
      applyInsets(top, bottom);
      return insets;
    });
    root.requestApplyInsets();
  }

  private void applyInsets(int top, int bottom) {
    topInset = top;
    bottomInset = bottom;
    if (fullscreen) return;
    ViewGroup.LayoutParams lp = header.getLayoutParams();
    if (lp != null) {
      lp.height = Theme.dp(activity, 58) + top;
      header.setLayoutParams(lp);
    }
    header.setPadding(Theme.dp(activity, 16), top, Theme.dp(activity, 16), 0);
    if (current != null) current.screen.onInsets();
  }

  public int topInset() { return topInset; }

  /** Full-screen video hides the app header and the system bars. */
  public void setFullscreen(boolean on) {
    if (fullscreen == on) return;
    fullscreen = on;
    if (on) {
      headerShell.setVisibility(View.GONE);
      hideSystemBars();
    } else {
      headerShell.setVisibility(View.VISIBLE);
      showSystemBars();
      applyInsets(topInset, bottomInset);
    }
    if (current != null) current.screen.onFullscreenChanged(on);
  }

  public boolean isFullscreen() { return fullscreen; }

  private void hideSystemBars() {
    View decor = activity.getWindow().getDecorView();
    decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        | View.SYSTEM_UI_FLAG_FULLSCREEN
        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
  }

  private void showSystemBars() {
    View decor = activity.getWindow().getDecorView();
    decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
  }

  /* ---------- navigation ---------- */

  public void openHome() { open("/"); }

  public void openAnime(int id, String tab) {
    open("/anime/" + id + (tab != null && !tab.isEmpty() ? "?tab=" + tab : ""));
  }

  public void openWatch(int id, int ep, int t) {
    open("/watch/" + id + (ep > 0 ? "?ep=" + ep : "") + (ep > 0 && t > 0 ? "&t=" + t : (ep <= 0 && t > 0 ? "?t=" + t : "")));
  }

  public void openBrowse(String params) {
    if (params == null) params = "";
    if (params.startsWith("?")) params = params.substring(1);
    open("/browse" + (params.isEmpty() ? "" : "?" + params));
  }

  public void openSchedule() { open("/schedule"); }
  public void openList() { open("/list"); }
  public void openStats() { open("/stats"); }
  public void openMangaList() { open("/manga"); }
  public void openManga(String id) { open("/manga/" + id); }
  public void openReader(String chapterId, int page) {
    open("/read/" + chapterId + (page > 1 ? "?page=" + page : ""));
  }
  public void openSettings() { open("/settings"); }

  public void open(String route) {
    Entry e = new Entry(route, null, null);
    stack.add(e);
    pushEntry(e, route);
  }

  public void replace(String route) {
    if (!stack.isEmpty()) {
      Entry old = stack.remove(stack.size() - 1);
      old.screen.onLeave();
    }
    open(route);
  }

  private Screen createScreen(String route) {
    Uri uri = Uri.parse(route);
    String path = uri.getPath() == null ? "/" : uri.getPath();
    if (path.equals("/") || path.isEmpty()) return new HomeScreen(this);
    if (path.startsWith("/anime/")) {
      try { return new AnimeScreen(this, Integer.parseInt(path.substring("/anime/".length())), route); }
      catch (Exception e) { return new HomeScreen(this); }
    }
    if (path.startsWith("/watch/")) {
      try { return new WatchScreen(this, Integer.parseInt(path.substring("/watch/".length())), route); }
      catch (Exception e) { return new HomeScreen(this); }
    }
    if (path.equals("/browse")) return new BrowseScreen(this, route);
    if (path.equals("/schedule")) return new ScheduleScreen(this);
    if (path.equals("/list")) return new ListScreen(this);
    if (path.equals("/stats")) return new StatsScreen(this);
    if (path.equals("/manga")) return new MangaScreen(this, route);
    if (path.startsWith("/manga/")) return new MangaDetailScreen(this, path.substring("/manga/".length()));
    if (path.startsWith("/read/")) return new MangaReaderScreen(this, path.substring("/read/".length()), route);
    if (path.equals("/settings")) return new SettingsScreen(this);
    return new HomeScreen(this);
  }

  private void pushEntry(Entry e, String route) {
    if (current != null) current.screen.onLeave();
    Screen screen = createScreen(route);
    View view = screen.build();
    Entry real = new Entry(route, screen, view);
    stack.set(stack.size() - 1, real);
    current = real;
    content.removeAllViews();
    content.addView(view, new FrameLayout.LayoutParams(-1, -1));
    screen.onShown();
  }

  public boolean handleBack() {
    if (webDialog != null && webDialog.isShowing()) {
      if (webOverlay != null && webOverlay.canGoBack()) { webOverlay.goBack(); return true; }
      closeWeb();
      return true;
    }
    if (drawerHost != null) { closeDrawer(); return true; }
    if (current != null && current.screen.onBack()) return true;
    if (fullscreen) { setFullscreen(false); return true; }
    if (stack.size() > 1) {
      Entry old = stack.remove(stack.size() - 1);
      old.screen.onLeave();
      Entry prev = stack.get(stack.size() - 1);
      current = prev;
      content.removeAllViews();
      content.addView(prev.view, new FrameLayout.LayoutParams(-1, -1));
      prev.screen.onShown();
      return true;
    }
    return false;
  }

  /** Lets the watch page swap the same route to another episode without growing history. */
  public void swapTop(String route, Screen screen) {
    if (stack.isEmpty()) { open(route); return; }
    if (current != null) current.screen.onLeave();
    View view = screen.build();
    Entry real = new Entry(route, screen, view);
    stack.set(stack.size() - 1, real);
    current = real;
    content.removeAllViews();
    content.addView(view, new FrameLayout.LayoutParams(-1, -1));
    screen.onShown();
  }

  public String currentRoute() { return current == null ? "/" : current.route; }

  /* ---------- drawer ---------- */

  private void openDrawer() {
    if (drawerHost != null) return;
    Context c = activity;
    FrameLayout host = new FrameLayout(c);
    host.setLayoutParams(new FrameLayout.LayoutParams(-1, -1));
    View scrim = new View(c);
    scrim.setBackgroundColor(0xB3000000);
    scrim.setOnClickListener(v -> closeDrawer());
    host.addView(scrim, new FrameLayout.LayoutParams(-1, -1));

    LinearLayout panel = new LinearLayout(c);
    panel.setOrientation(LinearLayout.VERTICAL);
    panel.setBackgroundColor(Theme.BG1);
    panel.setPadding(0, topInset + Theme.dp(c, 18), 0, bottomInset + Theme.dp(c, 18));
    int width = Math.min(Theme.dp(c, 292), (int) (c.getResources().getDisplayMetrics().widthPixels * 0.8f));
    FrameLayout.LayoutParams plp = new FrameLayout.LayoutParams(width, -1, Gravity.LEFT);
    host.addView(panel, plp);

    String[][] items = {
        {"Home", "ic_k_home", "/"},
        {"Browse", "ic_k_grid", "/browse"},
        {"Manga", "ic_k_book", "/manga"},
        {"Schedule", "ic_k_calendar", "/schedule"},
        {"Trending", "ic_k_fire", "/browse?sort=TRENDING_DESC"},
        {"Library", "ic_k_bookmark", "/list"},
        {"Stats", "ic_k_chart", "/stats"},
    };
    for (String[] item : items) {
      LinearLayout row = Theme.row(c);
      row.setPadding(Theme.dp(c, 20), 0, Theme.dp(c, 20), 0);
      int res = c.getResources().getIdentifier(item[1], "drawable", c.getPackageName());
      row.addView(Theme.iconNoLp(c, res, 18, Theme.TEXT2));
      TextView t = Theme.medium(c, item[0], 15f, Theme.TEXT);
      LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(-2, -2);
      tlp.setMargins(Theme.dp(c, 14), 0, 0, 0);
      row.addView(t, tlp);
      row.setLayoutParams(new LinearLayout.LayoutParams(-1, Theme.dp(c, 50)));
      final String target = item[2];
      row.setOnClickListener(v -> {
        closeDrawer();
        if ("/".equals(target)) {
          // "Home" always returns to the root without piling copies of Home.
          while (stack.size() > 1) {
            Entry old = stack.remove(stack.size() - 1);
            old.screen.onLeave();
          }
          Entry home = stack.get(0);
          if (!(home.screen instanceof HomeScreen)) {
            open("/");
          } else {
            current = home;
            content.removeAllViews();
            content.addView(home.view, new FrameLayout.LayoutParams(-1, -1));
            home.screen.onShown();
          }
        } else {
          open(target);
        }
      });
      panel.addView(row);
    }

    TextView about = Theme.medium(c, "Koma - native phone edition", 12f, Theme.TEXT2);
    about.setPadding(Theme.dp(c, 20), Theme.dp(c, 18), Theme.dp(c, 20), 0);
    panel.addView(about);

    drawerHost = host;
    root.addView(host, new FrameLayout.LayoutParams(-1, -1));
    host.setAlpha(0f);
    host.animate().alpha(1f).setDuration(140).start();
    panel.setTranslationX(-Theme.dpf(c, 40));
    panel.animate().translationX(0f).setDuration(180).start();
  }

  private void closeDrawer() {
    if (drawerHost == null) return;
    root.removeView(drawerHost);
    drawerHost = null;
  }

  /* ---------- shared pieces ---------- */

  public String abs(String url) {
    if (url == null) return "";
    if (url.startsWith("/")) return api.base() + url;
    return url;
  }

  public void toast(String message) {
    Toast.makeText(activity, message, Toast.LENGTH_SHORT).show();
  }

  public void openExternal(String url) {
    try {
      Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      activity.startActivity(i);
    } catch (Exception e) {
      toast("No app can open this link.");
    }
  }

  public void share(String text) {
    try {
      Intent i = new Intent(Intent.ACTION_SEND);
      i.setType("text/plain");
      i.putExtra(Intent.EXTRA_TEXT, text);
      activity.startActivity(Intent.createChooser(i, "Share"));
    } catch (Exception ignored) {}
  }

  /** Bottom-sheet style chooser used by filters, subtitle tracks and menus. */
  public void choose(String title, List<String> options, int selected, java.util.function.IntConsumer onPick) {
    Context c = activity;
    Dialog dialog = new Dialog(c);
    dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
    LinearLayout box = new LinearLayout(c);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setBackground(Theme.round(Theme.BG1, 18, c));
    box.setPadding(0, Theme.dp(c, 14), 0, bottomInset + Theme.dp(c, 12));

    TextView head = Theme.bold(c, title == null ? "" : title, 16f, Theme.TEXT);
    head.setPadding(Theme.dp(c, 20), Theme.dp(c, 6), Theme.dp(c, 20), Theme.dp(c, 10));
    box.addView(head);

    ScrollView scroll = new ScrollView(c);
    LinearLayout list = new LinearLayout(c);
    list.setOrientation(LinearLayout.VERTICAL);
    scroll.addView(list);
    for (int i = 0; i < options.size(); i++) {
      final int index = i;
      LinearLayout row = Theme.row(c);
      row.setPadding(Theme.dp(c, 20), 0, Theme.dp(c, 16), 0);
      row.setLayoutParams(new LinearLayout.LayoutParams(-1, Theme.dp(c, 46)));
      TextView label = Theme.text(c, options.get(i), 14.5f, i == selected ? Theme.TEXT : Theme.TEXT2,
          i == selected ? Typeface.BOLD : Typeface.NORMAL);
      row.addView(label, new LinearLayout.LayoutParams(0, -2, 1f));
      if (i == selected) row.addView(Theme.iconNoLp(c, R.drawable.ic_k_check, 16, Theme.TEXT));
      row.setOnClickListener(v -> {
        dialog.dismiss();
        onPick.accept(index);
      });
      list.addView(row);
    }
    box.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1f));

    dialog.setContentView(box);
    Window w = dialog.getWindow();
    if (w != null) {
      w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
      w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
      w.setGravity(Gravity.BOTTOM);
      w.setDimAmount(0.6f);
      w.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
    }
    dialog.show();
    if (w != null) {
      w.setLayout((int) (c.getResources().getDisplayMetrics().widthPixels - Theme.dpf(c, 20)),
          ViewGroup.LayoutParams.WRAP_CONTENT);
    }
  }

  public void confirm(String title, String message, String yes, Runnable onYes) {
    new android.app.AlertDialog.Builder(activity)
        .setTitle(title)
        .setMessage(message)
        .setPositiveButton(yes, (d, w) -> onYes.run())
        .setNegativeButton("Cancel", null)
        .show();
  }

  /** Small "section title + subtitle + View all" header for rails and pages. */
  public LinearLayout sectionHead(String title, String sub, String action, Runnable onAction) {
    Context c = activity;
    LinearLayout row = Theme.row(c);
    row.setPadding(Theme.dp(c, 16), 0, Theme.dp(c, 16), 0);
    LinearLayout col = new LinearLayout(c);
    col.setOrientation(LinearLayout.VERTICAL);
    TextView t = Theme.bold(c, title, 18f, Theme.TEXT);
    col.addView(t);
    if (sub != null && !sub.isEmpty()) {
      TextView s = Theme.medium(c, sub, 12f, Theme.TEXT2);
      s.setPadding(0, Theme.dp(c, 3), 0, 0);
      col.addView(s);
    }
    row.addView(col, new LinearLayout.LayoutParams(0, -2, 1f));
    if (action != null) {
      LinearLayout a = Theme.row(c);
      TextView at = Theme.medium(c, action, 12.5f, Theme.TEXT2);
      a.addView(at);
      a.addView(Theme.iconNoLp(c, R.drawable.ic_k_right, 13, Theme.TEXT2));
      a.setOnClickListener(v -> onAction.run());
      row.addView(a);
    }
    return row;
  }

  /** Horizontal rail built natively; content is added by the caller. */
  public LinearLayout rail(LinearLayout parent, int bottomMarginDp) {
    Context c = activity;
    android.widget.HorizontalScrollView hs = new android.widget.HorizontalScrollView(c);
    hs.setHorizontalScrollBarEnabled(false);
    hs.setOverScrollMode(View.OVER_SCROLL_NEVER);
    hs.setClipToPadding(false);
    hs.setPadding(Theme.dp(c, 16), Theme.dp(c, 12), Theme.dp(c, 16), 0);
    LinearLayout row = new LinearLayout(c);
    row.setOrientation(LinearLayout.HORIZONTAL);
    hs.addView(row, new android.widget.HorizontalScrollView.LayoutParams(-2, -2));
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
    lp.setMargins(0, 0, 0, Theme.dp(c, bottomMarginDp));
    parent.addView(hs, lp);
    return row;
  }

  public void addRailGap(LinearLayout row, int dp) {
    row.addView(Theme.hspacer(activity, dp));
  }

  public ScrollView pageScroll() {
    ScrollView sv = new ScrollView(activity);
    sv.setFillViewport(true);
    sv.setVerticalScrollBarEnabled(false);
    sv.setOverScrollMode(View.OVER_SCROLL_NEVER);
    sv.setClipToPadding(false);
    return sv;
  }

  /* ---------- built-in web interface (account setup, OpenSubtitles, backup tools) ---------- */

  public void openWebAccount() {
    openWeb("/", "(function t(n){var b=document.getElementById('settings-btn');if(b){b.click();setTimeout(function(){document.querySelector('[data-settings-tab=\"account\"]')?.click();},200);}else if(n<25){setTimeout(function(){t(n+1);},400);}})(0);");
  }

  public void openWeb(String path) { openWeb(path, null); }

  public void openWeb(String path, final String afterLoadJs) {
    Context c = activity;
    closeWeb();
    Dialog dialog = new Dialog(c, android.R.style.Theme_DeviceDefault_NoActionBar);
    dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
    LinearLayout box = new LinearLayout(c);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setBackgroundColor(Theme.BG);

    LinearLayout bar = Theme.row(c);
    bar.setPadding(Theme.dp(c, 12), topInset + Theme.dp(c, 8), Theme.dp(c, 12), Theme.dp(c, 8));
    bar.setBackgroundColor(Theme.BG);
    bar.addView(Theme.iconButton(c, R.drawable.ic_k_x, 34, 15, Theme.BG1, Theme.LINE, Theme.TEXT, v -> closeWeb()));
    bar.addView(Theme.hspacer(c, 10));
    TextView title = Theme.bold(c, "Koma web", 15f, Theme.TEXT);
    bar.addView(title, new LinearLayout.LayoutParams(0, -2, 1f));
    box.addView(bar, new LinearLayout.LayoutParams(-1, -2));
    View line = new View(c);
    line.setBackgroundColor(Theme.LINE);
    box.addView(line, new LinearLayout.LayoutParams(-1, 1));

    android.webkit.WebView wv = new android.webkit.WebView(c);
    android.webkit.WebSettings s = wv.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setUseWideViewPort(true);
    s.setLoadWithOverviewMode(false);
    s.setSupportZoom(false);
    wv.setBackgroundColor(Theme.BG);
    wv.addJavascriptInterface(new OverlayBridge(), "KomaAndroid");
    wv.setWebViewClient(new android.webkit.WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(android.webkit.WebView view, android.webkit.WebResourceRequest request) {
        String url = request.getUrl() == null ? "" : request.getUrl().toString();
        return handleWebUrl(view, url);
      }
      @Override public void onPageFinished(android.webkit.WebView view, String url) {
        if (afterLoadJs != null && url != null && url.startsWith(api.base())) {
          view.evaluateJavascript("setTimeout(function(){" + afterLoadJs + "}, 900);", null);
        }
      }
    });
    box.addView(wv, new LinearLayout.LayoutParams(-1, 0, 1f));
    webOverlay = wv;
    webDialog = dialog;
    dialog.setContentView(box);
    dialog.setOnDismissListener(d -> {
      if (oauthServer != null) { oauthServer.stop(); oauthServer = null; }
      if (webOverlay == wv) webOverlay = null;
    });
    dialog.show();
    // Seed the web origin with the native store's keys before the site's own
    // scripts boot, so account sync and the web pages see the same library.
    try {
      JSONObject snap = store.snapshot();
      String html = "<!doctype html><meta charset='utf-8'><script>(function(){try{var o=" + snap.toString()
          + ";for(var k in o){localStorage.setItem(k,o[k]);}}catch(e){}location.replace(" + JSONObject.quote(path) + ");})();</script>";
      wv.loadDataWithBaseURL(api.base() + "/", html, "text/html", "utf-8", null);
    } catch (Exception e) {
      wv.loadUrl(api.base() + path);
    }
  }

  private boolean handleWebUrl(android.webkit.WebView view, String url) {
    String scheme = com.koma.app.BuildConfig.APPLICATION_ID + "://auth/";
    if (url.startsWith(scheme)) {
      String converted = authUrlToLocal(url);
      if (converted != null) view.loadUrl(converted);
      return true;
    }
    if (url.startsWith("https://anilist.co/api/v2/oauth/authorize")
        || url.startsWith("https://myanimelist.net/v1/oauth2/authorize")) {
      try {
        if (oauthServer != null) oauthServer.stop();
        oauthServer = com.koma.app.OAuthCallbackServer.start(4000);
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.addCategory(Intent.CATEGORY_BROWSABLE);
        activity.startActivity(i);
      } catch (Exception e) {
        toast("Couldn't open account sign-in.");
      }
      return true;
    }
    return false;
  }

  private String authUrlToLocal(String value) {
    try {
      Uri uri = Uri.parse(value);
      String name = uri.getPathSegments().isEmpty() ? "" : uri.getPathSegments().get(0);
      if (!"anilist".equals(name) && !"myanimelist".equals(name)) return null;
      StringBuilder local = new StringBuilder(api.base()).append("/auth/").append(name);
      if (uri.getEncodedQuery() != null && !uri.getEncodedQuery().isEmpty()) local.append('?').append(uri.getEncodedQuery());
      if (uri.getEncodedFragment() != null && !uri.getEncodedFragment().isEmpty()) local.append('#').append(uri.getEncodedFragment());
      return local.toString();
    } catch (Exception e) { return null; }
  }

  /** MainActivity received the browser's app-scheme auth callback. */
  public boolean handleAuthUrl(String value) {
    if (webDialog == null || !webDialog.isShowing() || webOverlay == null) return false;
    String local = authUrlToLocal(value);
    if (local == null) return false;
    if (oauthServer != null) { oauthServer.stop(); oauthServer = null; }
    webOverlay.loadUrl(local);
    return true;
  }

  /** The subset of the Android shell bridge the site needs inside the web overlay. */
  public final class OverlayBridge {
    private String versionName() {
      try { return activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName; }
      catch (Exception e) { return "1.12.0"; }
    }

    @android.webkit.JavascriptInterface public String version() { return versionName(); }

    @android.webkit.JavascriptInterface public String updateStatus() {
      try {
        JSONObject o = new JSONObject();
        o.put("current", versionName());
        o.put("latest", versionName());
        o.put("outdated", false);
        o.put("state", "idle");
        o.put("checking", false);
        return o.toString();
      } catch (Exception e) { return "{}"; }
    }

    @android.webkit.JavascriptInterface public boolean updateCheck() { return false; }
    @android.webkit.JavascriptInterface public boolean updateShow() { return false; }
    @android.webkit.JavascriptInterface public boolean updateCancel() { return true; }
    @android.webkit.JavascriptInterface public boolean isTv() { return false; }
    @android.webkit.JavascriptInterface public String lanAddress() { return ""; }
    @android.webkit.JavascriptInterface public boolean canVoiceSearch() { return false; }
    @android.webkit.JavascriptInterface public boolean startVoiceSearch(String token) { return false; }
    @android.webkit.JavascriptInterface public String render(String input) { return null; }
    @android.webkit.JavascriptInterface public String episodeIndex(String input) {
      if (input == null || input.length() > 4000000) return null;
      try { return com.koma.app.KomaCore.episodeIndex(input); } catch (Throwable e) { return null; }
    }
    @android.webkit.JavascriptInterface public void pickBackup(String payload) {}
    @android.webkit.JavascriptInterface public void immersive(boolean on) {}
    @android.webkit.JavascriptInterface public void exit() {}
    @android.webkit.JavascriptInterface public void setTextEntry(boolean on) {}
  }

  private static final String DUMP_LOCAL =
      "(function(){try{var ks=['koma.v1','koma.shelf.v1','koma.progress','koma.journal.v1','koma.take.v1','koma.audio'];"
          + "var o={};ks.forEach(function(k){var v=localStorage.getItem(k);if(v!==null)o[k]=v;});return JSON.stringify(o);}catch(e){return '{}';}})()";

  private void closeWeb() {
    if (oauthServer != null) { oauthServer.stop(); oauthServer = null; }
    final Dialog dialog = webDialog;
    final android.webkit.WebView wv = webOverlay;
    webDialog = null;
    webOverlay = null;
    if (dialog == null) return;
    final Runnable dismiss = () -> {
      try { dialog.dismiss(); } catch (Exception ignored) {}
      if (wv != null) { try { wv.destroy(); } catch (Exception ignored) {} }
      if (current != null) current.screen.onShown();
    };
    String url = wv == null ? null : wv.getUrl();
    if (wv != null && url != null && url.startsWith(api.base())) {
      // Pull back anything the web account screen synced while it was open.
      wv.evaluateJavascript(DUMP_LOCAL, value -> {
        try {
          if (value != null) {
            Object first = new org.json.JSONTokener(value).nextValue();
            String json = first instanceof String ? (String) first : value;
            store.mergeSnapshot(new JSONObject(json));
          }
        } catch (Exception ignored) {}
        dismiss.run();
      });
      return;
    }
    dismiss.run();
  }
}
