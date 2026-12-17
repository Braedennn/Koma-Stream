package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/** Library: saved shows with shelf filters and a native poster grid. */
public final class ListScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private ScrollView scroll;
  private LinearLayout column;
  private LinearLayout tabsRow, grid;
  private JSONObject audioCounts = new JSONObject();
  private final List<JSONObject> media = new ArrayList<>();
  private String filter = "all";
  private boolean alive = true;
  private int cardWidthDp = 170;

  public ListScreen(PhoneApp app) { this.app = app; }

  @Override public View build() {
    Context c = app.activity;
    int screenDp = Math.round(c.getResources().getDisplayMetrics().widthPixels / c.getResources().getDisplayMetrics().density);
    cardWidthDp = (screenDp - 32 - 12) / 2;
    scroll = app.pageScroll();
    column = new LinearLayout(c);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(0, 0, 0, Theme.dp(c, 36) + app.bottomInset);
    scroll.addView(column, new LinearLayout.LayoutParams(-1, -2));

    LinkedHashSet<Integer> ids = app.store.libraryIds();
    if (ids.isEmpty()) { paintEmpty(); return scroll; }

    LinearLayout loading = new LinearLayout(c);
    loading.setGravity(Gravity.CENTER);
    loading.setPadding(0, Theme.dp(c, 80), 0, 0);
    loading.addView(new android.widget.ProgressBar(c));
    column.addView(loading, new LinearLayout.LayoutParams(-1, -2));

    StringBuilder sb = new StringBuilder();
    for (Integer id : ids) { if (sb.length() > 0) sb.append(','); sb.append(id); }
    final String idList = sb.toString();
    final int[] pending = {2};
    final Runnable done = () -> { if (--pending[0] == 0 && alive) paintLibrary(); };
    app.api.get("/api/media?ids=" + idList, new Api.Cb() {
      @Override public void ok(Object value) {
        media.clear();
        if (value instanceof JSONObject) media.addAll(Media.objects(((JSONObject) value).optJSONArray("media")));
        done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
    app.api.get("/api/audio?ids=" + idList, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONObject counts = ((JSONObject) value).optJSONObject("counts");
          if (counts != null) audioCounts = counts;
        }
        done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
    return scroll;
  }

  @Override public void onShown() {
    alive = true;
    if (column != null) {
      column.removeAllViews();
      if (app.store.libraryIds().isEmpty()) paintEmpty();
      else if (!media.isEmpty()) paintLibrary();
      else { media.clear(); buildIntoColumn(); }
    }
  }

  private void buildIntoColumn() {
    // Re-open the same flow after the library changed from another page.
    LinkedHashSet<Integer> ids = app.store.libraryIds();
    if (ids.isEmpty()) { paintEmpty(); return; }
    StringBuilder sb = new StringBuilder();
    for (Integer id : ids) { if (sb.length() > 0) sb.append(','); sb.append(id); }
    final String idList = sb.toString();
    app.api.get("/api/media?ids=" + idList, new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive) return;
        media.clear();
        if (value instanceof JSONObject) media.addAll(Media.objects(((JSONObject) value).optJSONArray("media")));
        app.api.get("/api/audio?ids=" + idList, new Api.Cb() {
          @Override public void ok(Object v) {
            if (v instanceof JSONObject) {
              JSONObject counts = ((JSONObject) v).optJSONObject("counts");
              if (counts != null) audioCounts = counts;
            }
            if (alive) paintLibrary();
          }
          @Override public void fail(String m) { if (alive) paintLibrary(); }
        });
      }
      @Override public void fail(String message) {}
    });
  }

  @Override public void onLeave() { alive = false; }

  @Override public void onInsets() {
    if (column != null) column.setPadding(0, 0, 0, Theme.dp(app.activity, 36) + app.bottomInset);
  }

  private void paintEmpty() {
    Context c = app.activity;
    column.removeAllViews();
    LinearLayout box = new LinearLayout(c);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setGravity(Gravity.CENTER_HORIZONTAL);
    box.setPadding(Theme.dp(c, 32), Theme.dp(c, 110), Theme.dp(c, 32), 0);
    Theme.FrameIcon bubble = new Theme.FrameIcon(c);
    bubble.setBackground(Theme.roundStroke(Theme.BG1, 18, Theme.LINE, 1, c));
    bubble.addView(Theme.iconNoLp(c, R.drawable.ic_k_bookmark, 24, Theme.TEXT2),
        new FrameLayout.LayoutParams(Theme.dp(c, 24), Theme.dp(c, 24), Gravity.CENTER));
    box.addView(bubble, new LinearLayout.LayoutParams(Theme.dp(c, 64), Theme.dp(c, 64)));
    TextView title = Theme.bold(c, "Your library is empty", 17f, Theme.TEXT);
    title.setGravity(Gravity.CENTER);
    title.setPadding(0, Theme.dp(c, 16), 0, 0);
    box.addView(title, new LinearLayout.LayoutParams(-1, -2));
    TextView body = Theme.medium(c, "Tap the + on any poster to put a show here - on your list, or on a shelf: planned, watching, watched, on hold, dropped. Koma also remembers which episodes you've watched.", 13f, Theme.TEXT2);
    body.setGravity(Gravity.CENTER);
    body.setLineSpacing(Theme.dpf(c, 3), 1f);
    body.setPadding(0, Theme.dp(c, 10), 0, 0);
    box.addView(body);
    LinearLayout btnWrap = new LinearLayout(c);
    btnWrap.setGravity(Gravity.CENTER);
    btnWrap.setPadding(0, Theme.dp(c, 14), 0, 0);
    btnWrap.addView(Theme.button(c, "Find something to watch", R.drawable.ic_k_search, true, true, 0,
        v -> app.openBrowse("")));
    box.addView(btnWrap);
    column.addView(box, new LinearLayout.LayoutParams(-1, -2));
  }

  private void paintLibrary() {
    if (!alive) return;
    Context c = app.activity;
    column.removeAllViews();
    LinearLayout head = new LinearLayout(c);
    head.setOrientation(LinearLayout.VERTICAL);
    head.setPadding(Theme.dp(c, 16), Theme.dp(c, 22), Theme.dp(c, 16), 0);
    head.addView(Theme.bold(c, "Library", 25f, Theme.TEXT));
    TextView sub = Theme.medium(c, "Everything you saved, and where it sits: planned, watching, finished, on hold, dropped.", 12.5f, Theme.TEXT2);
    sub.setPadding(0, Theme.dp(c, 8), 0, 0);
    head.addView(sub);
    column.addView(head, new LinearLayout.LayoutParams(-1, -2));

    android.widget.HorizontalScrollView hs = new android.widget.HorizontalScrollView(c);
    hs.setHorizontalScrollBarEnabled(false);
    hs.setClipToPadding(false);
    hs.setPadding(Theme.dp(c, 16), Theme.dp(c, 12), Theme.dp(c, 16), Theme.dp(c, 6));
    tabsRow = new LinearLayout(c);
    tabsRow.setOrientation(LinearLayout.HORIZONTAL);
    hs.addView(tabsRow, new android.widget.HorizontalScrollView.LayoutParams(-2, -2));
    column.addView(hs, new LinearLayout.LayoutParams(-1, -2));

    grid = new LinearLayout(c);
    grid.setOrientation(LinearLayout.VERTICAL);
    grid.setPadding(Theme.dp(c, 16), Theme.dp(c, 10), Theme.dp(c, 16), 0);
    column.addView(grid, new LinearLayout.LayoutParams(-1, -2));
    paintTabs();
    paintGrid();
  }

  private String[] filterKeys = {"all", "planned", "watching", "new", "done", "hold", "dropped"};
  private String[] filterLabels = {"All", "Plan to watch", "Continue watching", "Not started", "Watched", "On hold", "Dropped"};

  private String stage(JSONObject a) {
    String shelf = app.store.shelfOf(a.optInt("id"));
    if ("dropped".equals(shelf)) return "dropped";
    if ("hold".equals(shelf)) return "hold";
    if ("watched".equals(shelf)) return "done";
    if ("watching".equals(shelf)) return "watching";
    if ("planned".equals(shelf)) return "planned";
    int aired = Media.airedCount(a);
    int seen = app.store.watchedCount(a.optInt("id"));
    if ("FINISHED".equals(a.optString("status")) && aired > 0 && seen >= aired) return "done";
    boolean started = seen > 0 || app.store.progress(a.optInt("id")) != null;
    return started ? "watching" : "new";
  }

  private int countFor(String key) {
    int n = 0;
    for (JSONObject a : media) {
      if (key.equals("all")) { n++; continue; }
      String st = stage(a);
      if (st.equals(key) && !(key.equals("watching") && app.store.continueHidden(a.optInt("id")))) n++;
    }
    return n;
  }

  private void paintTabs() {
    Context c = app.activity;
    tabsRow.removeAllViews();
    for (int i = 0; i < filterKeys.length; i++) {
      final String key = filterKeys[i];
      boolean on = key.equals(filter);
      LinearLayout tab = Theme.row(c);
      tab.setBackground(on ? Theme.round(Theme.TEXT, 999, c) : Theme.roundStroke(Theme.BG1, 999, Theme.LINE, 1, c));
      tab.setPadding(Theme.dp(c, 12), Theme.dp(c, 7), Theme.dp(c, 12), Theme.dp(c, 7));
      LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
      lp.setMargins(0, 0, Theme.dp(c, 6), 0);
      tab.setLayoutParams(lp);
      tab.addView(Theme.bold(c, filterLabels[i], 12f, on ? Theme.PRIMARY_FG : Theme.TEXT));
      TextView n = Theme.medium(c, " " + countFor(key), 10.5f, on ? 0xAA242424 : Theme.TEXT2);
      tab.addView(n);
      tab.setOnClickListener(v -> { filter = key; paintTabs(); paintGrid(); });
      tabsRow.addView(tab);
    }
  }

  private void paintGrid() {
    Context c = app.activity;
    grid.removeAllViews();
    List<JSONObject> shown = new ArrayList<>();
    for (JSONObject a : media) {
      if (filter.equals("all") || stage(a).equals(filter)) {
        if (filter.equals("watching") && app.store.continueHidden(a.optInt("id"))) continue;
        shown.add(a);
      }
    }
    if (shown.isEmpty()) {
      String title, body; int iconRes;
      switch (filter) {
        case "planned": iconRes = R.drawable.ic_k_calendar; title = "Nothing planned";
          body = "Shows you mean to watch later - put them on the Plan to watch shelf and they wait here."; break;
        case "watching": iconRes = R.drawable.ic_k_play; title = "Nothing to continue";
          body = "Start an episode, mark it Watching or Rewatching on your connected account, or put it on this shelf yourself."; break;
        case "new": iconRes = R.drawable.ic_k_list; title = "Nothing here yet";
          body = "These are the shows in your library that you haven't started in Koma."; break;
        case "done": iconRes = R.drawable.ic_k_check; title = "Nothing finished yet";
          body = "Shows you've watched all the way through - or put on the Watched shelf - show up here."; break;
        case "hold": iconRes = R.drawable.ic_k_clock; title = "Nothing on hold";
          body = "A show you're pausing for later can wait here."; break;
        case "dropped": iconRes = R.drawable.ic_k_x; title = "Nothing dropped";
          body = "A show you gave up on can sit here, out of the way."; break;
        default: iconRes = R.drawable.ic_k_list; title = "Nothing here"; body = "No shows in your library match this filter yet.";
      }
      LinearLayout box = new LinearLayout(c);
      box.setOrientation(LinearLayout.VERTICAL);
      box.setGravity(Gravity.CENTER);
      box.setPadding(0, Theme.dp(c, 40), 0, 0);
      Theme.FrameIcon bubble = new Theme.FrameIcon(c);
      bubble.setBackground(Theme.roundStroke(Theme.BG1, 16, Theme.LINE, 1, c));
      bubble.addView(Theme.iconNoLp(c, iconRes, 20, Theme.TEXT2), new FrameLayout.LayoutParams(Theme.dp(c, 20), Theme.dp(c, 20), Gravity.CENTER));
      LinearLayout wrap = new LinearLayout(c);
      wrap.setGravity(Gravity.CENTER);
      wrap.addView(bubble, new LinearLayout.LayoutParams(Theme.dp(c, 54), Theme.dp(c, 54)));
      box.addView(wrap);
      TextView t = Theme.bold(c, title, 16f, Theme.TEXT);
      t.setPadding(0, Theme.dp(c, 12), 0, 0);
      box.addView(t);
      TextView p = Theme.medium(c, body, 13f, Theme.TEXT2);
      p.setGravity(Gravity.CENTER);
      p.setPadding(Theme.dp(c, 10), Theme.dp(c, 6), Theme.dp(c, 10), 0);
      box.addView(p);
      grid.addView(box, new LinearLayout.LayoutParams(-1, -2));
      return;
    }
    LinearLayout row = null;
    int col = 0;
    int w = cardWidthDp;
    for (JSONObject a : shown) {
      if (col == 0) {
        row = Theme.row(c);
        row.setGravity(Gravity.TOP);
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(-1, -2);
        rlp.setMargins(0, 0, 0, Theme.dp(c, 22));
        grid.addView(row, rlp);
      }
      final int id = a.optInt("id");
      Cards.AnimeCard card = new Cards.AnimeCard(app, w);
      card.bind(a, Media.Audio.from(audioCounts, id));
      card.setOnLongClickListener(v -> { chooseShelf(id); return true; });
      LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(Theme.dp(c, w), -2);
      if (col == 0) clp.setMargins(0, 0, Theme.dp(c, 12), 0);
      row.addView(card, clp);
      col = (col + 1) % 2;
    }
  }

  private void chooseShelf(int id) {
    List<String> opts = new ArrayList<>();
    opts.add("My list only (no shelf)");
    opts.add("Plan to watch");
    opts.add("Continue watching");
    opts.add("Watched");
    opts.add("On hold");
    opts.add("Dropped");
    String[] values = {"", "planned", "watching", "watched", "hold", "dropped"};
    String current = app.store.shelfOf(id);
    int selected = 0;
    for (int i = 0; i < values.length; i++) if (values[i].equals(current)) selected = i;
    app.choose("Move to shelf", opts, selected, i -> {
      app.store.setShelf(id, values[i]);
      paintTabs();
      paintGrid();
    });
  }
}
