package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

/** Home: native Spotlight, continue watching and catalogue rails. */
public final class HomeScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private ScrollView scroll;
  private LinearLayout column;
  private LinearLayout heroBox;
  private List<JSONObject> spotlight = new ArrayList<>();
  private int slide = 0;
  private JSONObject audioCounts;
  private JSONObject home;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final Runnable advance = new Runnable() {
    @Override public void run() {
      if (heroBox != null && heroBox.isAttachedToWindow() && spotlight.size() > 1) {
        slide = (slide + 1) % spotlight.size();
        paintHero();
        handler.postDelayed(this, 8000);
      }
    }
  };
  private boolean alive;

  public HomeScreen(PhoneApp app) { this.app = app; }

  @Override public View build() {
    Context c = app.activity;
    scroll = app.pageScroll();
    column = new LinearLayout(c);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(0, 0, 0, Theme.dp(c, 36) + app.bottomInset);
    scroll.addView(column, new FrameLayout.LayoutParams(-1, -2));

    ProgressBar loading = new ProgressBar(c);
    LinearLayout wrap = new LinearLayout(c);
    wrap.setGravity(Gravity.CENTER);
    wrap.setPadding(0, Theme.dp(c, 80), 0, 0);
    wrap.addView(loading);
    column.addView(wrap, new LinearLayout.LayoutParams(-1, -2));

    alive = true;
    app.api.get("/api/home", new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive || !(value instanceof JSONObject)) return;
        home = (JSONObject) value;
        loadExtras();
      }
      @Override public void fail(String message) {
        if (!alive) return;
        column.removeAllViews();
        showError(message);
      }
    });
    return scroll;
  }

  @Override public void onShown() {
    alive = true;
    if (home != null) loadExtras();
  }

  @Override public void onLeave() {
    alive = false;
    handler.removeCallbacks(advance);
  }

  @Override public void onInsets() {
    if (column != null) column.setPadding(0, 0, 0, Theme.dp(app.activity, 36) + app.bottomInset);
  }

  private void showError(String message) {
    Context c = app.activity;
    TextView t = Theme.medium(c, "Koma couldn't reach the catalogue.\n" + message, 13.5f, Theme.TEXT2);
    t.setGravity(Gravity.CENTER);
    t.setPadding(Theme.dp(c, 28), Theme.dp(c, 90), Theme.dp(c, 28), 0);
    column.addView(t, new LinearLayout.LayoutParams(-1, -2));
    LinearLayout retryWrap = new LinearLayout(c);
    retryWrap.setGravity(Gravity.CENTER);
    retryWrap.setPadding(0, Theme.dp(c, 16), 0, 0);
    retryWrap.addView(Theme.button(c, "Try again", R.drawable.ic_k_reload, true, v -> app.replace("/")));
    column.addView(retryWrap, new LinearLayout.LayoutParams(-1, -2));
  }

  private void loadExtras() {
    final LinkedHashSet<Integer> ids = new LinkedHashSet<>();
    for (String key : new String[]{"trending", "airing", "top", "upcoming"}) {
      for (JSONObject m : Media.objects(home.optJSONArray(key))) {
        if (ids.size() < 100) ids.add(m.optInt("id"));
      }
    }
    StringBuilder sb = new StringBuilder();
    for (Integer id : ids) { if (sb.length() > 0) sb.append(','); sb.append(id); }
    final String audioQuery = sb.toString();
    app.api.get("/api/audio?ids=" + audioQuery, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) audioCounts = ((JSONObject) value).optJSONObject("counts");
        if (alive) render();
      }
      @Override public void fail(String message) { if (alive) render(); }
    });
  }

  private void render() {
    Context c = app.activity;
    if (column == null) return;
    column.removeAllViews();
    handler.removeCallbacks(advance);

    spotlight = new ArrayList<>();
    if (home != null) {
      List<JSONObject> trend = Media.objects(home.optJSONArray("trending"));
      for (int i = 0; i < Math.min(7, trend.size()); i++) spotlight.add(trend.get(i));
    }
    if (slide >= spotlight.size()) slide = 0;
    heroBox = new LinearLayout(c);
    heroBox.setOrientation(LinearLayout.VERTICAL);
    heroBox.setPadding(Theme.dp(c, 16), Theme.dp(c, 8), Theme.dp(c, 16), 0);
    column.addView(heroBox, new LinearLayout.LayoutParams(-1, -2));
    paintHero();
    if (spotlight.size() > 1) handler.postDelayed(advance, 8000);

    // Continue watching rail.
    JSONArray cont = null;
    // Continue data was collected during loadExtras; rebuild it synchronously from the cache.
    if (app.store.progressAll().length() > 0) renderContinue();

    if (home == null) return;
    renderRail("Trending now", "What everyone is watching this week.", Media.objects(home.optJSONArray("trending")),
        "View all", () -> app.openBrowse("sort=TRENDING_DESC"));
    JSONObject season = home.optJSONObject("season");
    if (season != null) {
      String seasonName = Media.seasonLabel(season.optString("season", ""), season.optInt("year", 0));
      String s = season.optString("season", "");
      int y = season.optInt("year", 0);
      renderRail(seasonName + " season", "Airing right now, most popular first.",
          Media.objects(home.optJSONArray("airing")), "View all",
          () -> app.openBrowse("season=" + s + "&year=" + y));
    }
    renderRail("Top rated", "The highest rated on AniList.", Media.objects(home.optJSONArray("top")),
        "View all", () -> app.openBrowse("sort=SCORE_DESC"));
    renderRail("Upcoming", "Announced and not aired yet.", Media.objects(home.optJSONArray("upcoming")),
        null, null);
  }

  private void renderContinue() {
    final List<JSONObject> entries = new ArrayList<>();
    JSONObject progress = app.store.progressAll();
    JSONObject slots = new JSONObject();
    List<Integer> ids = new ArrayList<>();
    java.util.Iterator<String> keys = progress.keys();
    while (keys.hasNext()) {
      String k = keys.next();
      try {
        int id = Integer.parseInt(k);
        if (app.store.continueHidden(id)) continue;
        JSONObject slot = progress.optJSONObject(k);
        if (slot == null) continue;
        ids.add(id);
        slots.put(k, slot);
      } catch (Exception ignored) {}
    }
    if (ids.isEmpty()) return;
    StringBuilder sb = new StringBuilder();
    for (Integer id : ids) { if (sb.length() > 0) sb.append(','); sb.append(id); }
    final LinearLayout holder = new LinearLayout(app.activity);
    holder.setOrientation(LinearLayout.VERTICAL);
    app.api.get("/api/media?ids=" + sb, new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive || !(value instanceof JSONObject)) return;
        JSONArray arr = ((JSONObject) value).optJSONArray("media");
        if (arr == null || arr.length() == 0) return;
        // Insert at index 1: after the Spotlight block, before the catalogue rails.
        LinearLayout.LayoutParams headLp = new LinearLayout.LayoutParams(-1, -2);
        headLp.setMargins(0, Theme.dp(app.activity, 24), 0, 0);
        holder.addView(app.sectionHead("Continue watching", "Pick up where you left off", null, null), headLp);
        LinearLayout row = app.rail(holder, 8);
        for (int i = 0; i < arr.length(); i++) {
          JSONObject m = arr.optJSONObject(i);
          if (m == null) continue;
          JSONObject slot = slots.optJSONObject(String.valueOf(m.optInt("id")));
          if (slot == null) continue;
          row.addView(new Cards.ProgressCard(app, m, slot));
          if (i < arr.length() - 1) app.addRailGap(row, 12);
        }
        if (column.getChildCount() > 1) column.addView(holder, 1, new LinearLayout.LayoutParams(-1, -2));
        else column.addView(holder, new LinearLayout.LayoutParams(-1, -2));
      }
      @Override public void fail(String message) {}
    });
  }

  private void renderRail(String title, String sub, List<JSONObject> items, String action, Runnable onAction) {
    if (items == null || items.isEmpty()) return;
    Context c = app.activity;
    LinearLayout head = app.sectionHead(title, sub, action, onAction);
    LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(-1, -2);
    hlp.setMargins(0, Theme.dp(c, 24), 0, 0);
    column.addView(head, hlp);
    LinearLayout row = app.rail(column, 0);
    int width = 132;
    for (int i = 0; i < items.size(); i++) {
      JSONObject a = items.get(i);
      Cards.AnimeCard card = new Cards.AnimeCard(app, width);
      card.bind(a, Media.Audio.from(audioCounts, a.optInt("id")));
      row.addView(card);
      if (i < items.size() - 1) app.addRailGap(row, 12);
    }
  }

  private void paintHero() {
    Context c = app.activity;
    if (heroBox == null || spotlight.isEmpty()) return;
    JSONObject a = spotlight.get(slide);
    heroBox.removeAllViews();

    // "Spotlight 1 of 7" pill.
    LinearLayout badge = Theme.row(c);
    badge.setBackground(Theme.roundStroke(Theme.BG1, 999, Theme.LINE, 1, c));
    badge.setPadding(Theme.dp(c, 10), Theme.dp(c, 5), Theme.dp(c, 10), Theme.dp(c, 5));
    badge.addView(Theme.iconNoLp(c, R.drawable.ic_k_spark, 12, Theme.TEXT2));
    TextView bt = Theme.bold(c, " Spotlight " + (slide + 1) + " of " + spotlight.size() + "  ›", 11f, Theme.TEXT2);
    badge.addView(bt);
    badge.setOnClickListener(v -> app.openAnime(a.optInt("id"), null));
    LinearLayout badgeWrap = new LinearLayout(c);
    badgeWrap.addView(badge);
    heroBox.addView(badgeWrap, Theme.wrap());

    // Title/meta on the left, artwork on the right.
    LinearLayout head = Theme.row(c);
    head.setGravity(Gravity.TOP);
    LinearLayout left = new LinearLayout(c);
    left.setOrientation(LinearLayout.VERTICAL);
    TextView title = Theme.bold(c, Media.name(a), 27f, Theme.TEXT);
    Theme.maxLines(title, 2);
    left.addView(title);

    FlowLayout meta = new FlowLayout(c);
    meta.setGaps(Theme.dp(c, 6), Theme.dp(c, 5));
    meta.setPadding(0, Theme.dp(c, 8), 0, 0);
    String sc = Media.score(a);
    if (!sc.isEmpty()) {
      LinearLayout scoreBox = Theme.row(c);
      scoreBox.addView(Theme.iconNoLp(c, R.drawable.ic_k_star, 12, Theme.STAR));
      TextView st = Theme.bold(c, " " + sc, 12f, Theme.STAR);
      scoreBox.addView(st);
      meta.addView(scoreBox);
    }
    if (!a.optString("format", "").isEmpty()) meta.addView(Theme.medium(c, Media.pretty(a.optString("format")), 12f, Theme.TEXT2));
    String eps = Media.eps(a);
    if (!eps.isEmpty()) meta.addView(Theme.medium(c, eps, 12f, Theme.TEXT2));
    int year = a.optInt("seasonYear", 0);
    if (year > 0) meta.addView(Theme.medium(c, String.valueOf(year), 12f, Theme.TEXT2));
    Media.Audio audio = Media.Audio.from(audioCounts, a.optInt("id"));
    int count = Math.max(audio.sub, audio.dub);
    if (count > 0) {
      LinearLayout aud = Theme.row(c);
      aud.setBackground(Theme.roundStroke(Theme.BG1, 999, Theme.LINE, 1, c));
      aud.setPadding(Theme.dp(c, 7), Theme.dp(c, 3), Theme.dp(c, 8), Theme.dp(c, 3));
      aud.addView(Theme.iconNoLp(c, R.drawable.ic_k_cc, 11, Theme.TEXT));
      TextView at = Theme.bold(c, " " + count, 11f, Theme.TEXT);
      aud.addView(at);
      meta.addView(aud);
    }
    left.addView(meta, new LinearLayout.LayoutParams(-1, -2));
    head.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));

    FrameLayout figure = new FrameLayout(c);
    int fw = 124, fh = 80;
    figure.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, fw), Theme.dp(c, fh)));
    Theme.roundClip(figure, 10, c);
    figure.setBackground(Theme.round(Theme.BG1, 10, c));
    ImageView art = new ImageView(c);
    art.setScaleType(ImageView.ScaleType.CENTER_CROP);
    Img.load(art, app.abs(Media.banner(a)), Theme.dp(c, fw));
    figure.addView(art, new FrameLayout.LayoutParams(-1, -1));
    figure.setOnClickListener(v -> app.openAnime(a.optInt("id"), null));
    LinearLayout.LayoutParams flp = new LinearLayout.LayoutParams(Theme.dp(c, fw), Theme.dp(c, fh));
    flp.setMargins(Theme.dp(c, 10), Theme.dp(c, 4), 0, 0);
    head.addView(figure, flp);
    heroBox.addView(head, Theme.match());

    // Actions.
    LinearLayout actions = Theme.row(c);
    LinearLayout.LayoutParams alp = new LinearLayout.LayoutParams(-1, -2);
    alp.setMargins(0, Theme.dp(c, 14), 0, 0);
    JSONObject progress = app.store.progress(a.optInt("id"));
    boolean startable = !"NOT_YET_RELEASED".equals(a.optString("status"));
    if (startable) {
      final int ep = progress != null ? progress.optInt("ep", 1) : 1;
      final int t = progress != null ? (int) Math.round(progress.optDouble("t", 0)) : 0;
      String label = progress != null ? "Continue Episode " + ep : "Watch Episode 1";
      LinearLayout watch = Theme.button(c, label, R.drawable.ic_k_play, true, true, 0,
          v -> app.openWatch(a.optInt("id"), ep, t));
      actions.addView(watch);
      actions.addView(Theme.hspacer(c, 8));
    }
    final boolean inList = app.store.inList(a.optInt("id"));
    LinearLayout list = Theme.button(c, inList ? "In My list" : "My list", inList ? R.drawable.ic_k_check : R.drawable.ic_k_plus,
        false, true, 0, null);
    list.setOnClickListener(v -> {
      boolean added = app.store.toggleList(a.optInt("id"));
      app.toast(added ? "Added to My list" : "Removed from My list");
      paintHero();
    });
    actions.addView(list);
    heroBox.addView(actions, alp);

    // Carousel controls.
    LinearLayout ctrl = Theme.row(c);
    LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(-1, -2);
    clp.setMargins(0, Theme.dp(c, 12), 0, 0);
    Theme.FrameIcon prev = Theme.iconButton(c, R.drawable.ic_k_left, 32, 14, Theme.BG1, Theme.LINE, Theme.TEXT, v -> {
      slide = (slide - 1 + spotlight.size()) % spotlight.size();
      paintHero();
    });
    ctrl.addView(prev);
    LinearLayout dots = Theme.row(c);
    dots.setPadding(Theme.dp(c, 12), 0, Theme.dp(c, 12), 0);
    for (int i = 0; i < spotlight.size(); i++) {
      View dot = new View(c);
      LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(Theme.dp(c, i == slide ? 18 : 8), Theme.dp(c, 3));
      dlp.setMargins(0, 0, Theme.dp(c, 4), 0);
      dot.setLayoutParams(dlp);
      dot.setBackground(Theme.round(i == slide ? Theme.TEXT : 0x55F8F8F8, 99, c));
      dots.addView(dot);
    }
    ctrl.addView(dots, Theme.wrap());
    ctrl.addView(Theme.hspacer(c, 4));
    Theme.FrameIcon next = Theme.iconButton(c, R.drawable.ic_k_right, 32, 14, Theme.BG1, Theme.LINE, Theme.TEXT, v -> {
      slide = (slide + 1) % spotlight.size();
      paintHero();
    });
    ctrl.addView(next);
    heroBox.addView(ctrl, clp);
  }
}
