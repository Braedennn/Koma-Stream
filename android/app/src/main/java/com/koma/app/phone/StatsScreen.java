package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Stats: counts computed from the local watch journal. */
public final class StatsScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private ScrollView scroll;
  private LinearLayout column;
  private boolean alive = true;

  public StatsScreen(PhoneApp app) { this.app = app; }

  @Override public View build() {
    Context c = app.activity;
    scroll = app.pageScroll();
    column = new LinearLayout(c);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(0, 0, 0, Theme.dp(c, 36) + app.bottomInset);
    scroll.addView(column, new LinearLayout.LayoutParams(-1, -2));

    JSONArray journal = app.store.journal();
    JSONArray entries = new JSONArray();
    for (int i = 0; i < journal.length(); i++) {
      JSONObject e = journal.optJSONObject(i);
      if (e != null && e.optInt("ep", 0) > 0) entries.put(e);
    }
    if (entries.length() == 0) { paintEmpty(); return scroll; }
    paintStats(entries);
    return scroll;
  }

  @Override public void onLeave() { alive = false; }

  @Override public void onShown() { alive = true; }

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
    TextView title = Theme.bold(c, "No stats to show", 17f, Theme.TEXT);
    title.setGravity(Gravity.CENTER);
    title.setPadding(0, Theme.dp(c, 16), 0, 0);
    box.addView(title, new LinearLayout.LayoutParams(-1, -2));
    TextView body = Theme.medium(c, "Koma logs your finished episodes on this device from here on - this page fills up as you watch. Your Library and sync run regardless.", 13f, Theme.TEXT2);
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

  private void paintStats(JSONArray entries) {
    Context c = app.activity;
    column.removeAllViews();
    long totalSeconds = 0;
    int sub = 0, dub = 0;
    Set<Integer> shows = new HashSet<>();
    Set<String> days = new HashSet<>();
    final Map<Integer, Integer> counts = new LinkedHashMap<>();
    SimpleDateFormat dayFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    for (int i = 0; i < entries.length(); i++) {
      JSONObject e = entries.optJSONObject(i);
      if (e == null) continue;
      int id = e.optInt("id", 0);
      shows.add(id);
      counts.put(id, counts.containsKey(id) ? counts.get(id) + 1 : 1);
      long dur = e.optLong("dur", 0);
      totalSeconds += dur > 0 ? dur : 24 * 60;
      if ("dub".equals(e.optString("type"))) dub++; else sub++;
      long at = e.optLong("at", 0);
      if (at > 0) days.add(dayFmt.format(new Date(at)));
    }
    int episodes = entries.length();
    long mins = totalSeconds / 60;
    String time = mins >= 60 ? (mins / 60) + "h " + (mins % 60) + "m" : mins + "m";

    LinearLayout head = new LinearLayout(c);
    head.setOrientation(LinearLayout.VERTICAL);
    head.setPadding(Theme.dp(c, 16), Theme.dp(c, 22), Theme.dp(c, 16), 0);
    head.addView(Theme.bold(c, "Stats", 25f, Theme.TEXT));
    TextView subTitle = Theme.medium(c, "Your watch history on this device.", 12.5f, Theme.TEXT2);
    subTitle.setPadding(0, Theme.dp(c, 8), 0, 0);
    head.addView(subTitle);
    column.addView(head, new LinearLayout.LayoutParams(-1, -2));

    LinearLayout grid = new LinearLayout(c);
    grid.setOrientation(LinearLayout.VERTICAL);
    grid.setPadding(Theme.dp(c, 16), Theme.dp(c, 16), Theme.dp(c, 16), 0);
    String[][] stats = {
        {String.valueOf(episodes), "Episodes watched"},
        {time, "Time watched"},
        {String.valueOf(shows.size()), "Shows watched"},
        {String.valueOf(days.size()), "Days watched"},
    };
    for (int r = 0; r < 2; r++) {
      LinearLayout row = Theme.row(c);
      row.setGravity(Gravity.TOP);
      LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(-1, -2);
      if (r > 0) rlp.setMargins(0, Theme.dp(c, 10), 0, 0);
      for (int col = 0; col < 2; col++) {
        String[] s = stats[r * 2 + col];
        LinearLayout card = new LinearLayout(c);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Theme.roundStroke(Theme.BG1, 14, Theme.LINE, 1, c));
        card.setPadding(Theme.dp(c, 14), Theme.dp(c, 14), Theme.dp(c, 14), Theme.dp(c, 14));
        card.addView(Theme.bold(c, s[0], 25f, Theme.TEXT));
        TextView lbl = Theme.medium(c, s[1], 11.5f, Theme.TEXT2);
        lbl.setPadding(0, Theme.dp(c, 5), 0, 0);
        card.addView(lbl);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0, -2, 1f);
        if (col == 0) clp.setMargins(0, 0, Theme.dp(c, 5), 0); else clp.setMargins(Theme.dp(c, 5), 0, 0, 0);
        row.addView(card, clp);
      }
      grid.addView(row, rlp);
    }
    // Audio split.
    LinearLayout audioCard = new LinearLayout(c);
    audioCard.setOrientation(LinearLayout.VERTICAL);
    audioCard.setBackground(Theme.roundStroke(Theme.BG1, 14, Theme.LINE, 1, c));
    audioCard.setPadding(Theme.dp(c, 14), Theme.dp(c, 12), Theme.dp(c, 14), Theme.dp(c, 12));
    LinearLayout.LayoutParams al = new LinearLayout.LayoutParams(-1, -2);
    al.setMargins(0, Theme.dp(c, 10), 0, 0);
    audioCard.addView(Theme.bold(c, "Audio", 13f, Theme.TEXT));
    LinearLayout audioRow = Theme.row(c);
    audioRow.setPadding(0, Theme.dp(c, 6), 0, 0);
    audioRow.addView(Theme.medium(c, "Subtitled: " + sub, 12f, Theme.TEXT2), new LinearLayout.LayoutParams(0, -2, 1f));
    audioRow.addView(Theme.medium(c, "Dubbed: " + dub, 12f, Theme.TEXT2));
    audioCard.addView(audioRow);
    grid.addView(audioCard, al);
    column.addView(grid, new LinearLayout.LayoutParams(-1, -2));

    // Most watched shows.
    List<Map.Entry<Integer, Integer>> ranked = new ArrayList<>(counts.entrySet());
    ranked.sort((a, b) -> Integer.compare(b.getValue(), a.getValue()));
    if (ranked.size() > 10) ranked = ranked.subList(0, 10);
    final List<Map.Entry<Integer, Integer>> top = ranked;
    TextView mw = Theme.bold(c, "Most watched", 17f, Theme.TEXT);
    mw.setPadding(Theme.dp(c, 16), Theme.dp(c, 24), Theme.dp(c, 16), Theme.dp(c, 6));
    column.addView(mw);
    final LinearLayout listBox = new LinearLayout(c);
    listBox.setOrientation(LinearLayout.VERTICAL);
    listBox.setPadding(Theme.dp(c, 16), Theme.dp(c, 6), Theme.dp(c, 16), 0);
    column.addView(listBox, new LinearLayout.LayoutParams(-1, -2));
    LinearLayout loading = new LinearLayout(c);
    loading.setGravity(Gravity.CENTER);
    loading.addView(new ProgressBar(c));
    listBox.addView(loading, new LinearLayout.LayoutParams(-1, Theme.dp(c, 60)));
    StringBuilder ids = new StringBuilder();
    for (Map.Entry<Integer, Integer> e : top) { if (ids.length() > 0) ids.append(','); ids.append(e.getKey()); }
    app.api.get("/api/media?ids=" + ids, new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive) return;
        Map<Integer, JSONObject> byId = new HashMap<>();
        if (value instanceof JSONObject) {
          for (JSONObject m : Media.objects(((JSONObject) value).optJSONArray("media"))) byId.put(m.optInt("id"), m);
        }
        listBox.removeAllViews();
        int rank = 0;
        for (Map.Entry<Integer, Integer> e : top) {
          JSONObject m = byId.get(e.getKey());
          if (m == null) continue;
          rank++;
          LinearLayout row = Theme.row(c);
          row.setPadding(0, Theme.dp(c, 8), 0, Theme.dp(c, 8));
          TextView num = Theme.bold(c, String.valueOf(rank), 14f, Theme.TEXT2);
          num.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 24), -2));
          row.addView(num);
          ImageView pic = new ImageView(c);
          pic.setScaleType(ImageView.ScaleType.CENTER_CROP);
          pic.setBackground(Theme.round(Theme.BG1, 8, c));
          Theme.roundClip(pic, 8, c);
          Img.load(pic, app.abs(Media.poster(m)), Theme.dp(c, 40));
          row.addView(pic, new LinearLayout.LayoutParams(Theme.dp(c, 40), Theme.dp(c, 56)));
          LinearLayout col = new LinearLayout(c);
          col.setOrientation(LinearLayout.VERTICAL);
          col.setPadding(Theme.dp(c, 10), 0, 0, 0);
          TextView title = Theme.bold(c, Media.name(m), 13f, Theme.TEXT);
          Theme.single(title);
          col.addView(title);
          TextView subline = Theme.medium(c, e.getValue() + (e.getValue() == 1 ? " episode" : " episodes"), 11.5f, Theme.TEXT2);
          subline.setPadding(0, Theme.dp(c, 3), 0, 0);
          col.addView(subline);
          row.addView(col, new LinearLayout.LayoutParams(0, -2, 1f));
          row.setOnClickListener(v -> app.openAnime(m.optInt("id"), null));
          listBox.addView(row);
          View line = new View(c);
          line.setBackgroundColor(Theme.LINE);
          listBox.addView(line, new LinearLayout.LayoutParams(-1, 1));
        }
        if (listBox.getChildCount() == 0) {
          TextView none = Theme.medium(c, "Your finished episodes are recorded, but their titles couldn't be loaded.", 12.5f, Theme.TEXT2);
          listBox.addView(none);
        }
      }
      @Override public void fail(String message) {
        if (!alive) return;
        listBox.removeAllViews();
        listBox.addView(Theme.medium(c, "Couldn't load the titles for your history.", 12.5f, Theme.TEXT2));
      }
    });
  }
}
