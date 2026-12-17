package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Airing schedule: week navigation, day cards and the day's episode slots. */
public final class ScheduleScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private ScrollView scroll;
  private LinearLayout column;
  private int offset = 0, day = -1, todayIdx = -1;
  private boolean mine = false, alive = true;
  private Calendar start;
  private Calendar[] days;
  private final List<List<JSONObject>> byDay = new ArrayList<>();
  private LinearLayout dayRow, slotsBox, weekNav;
  private TextView countView, weekLabel;
  private LinearLayout toolsRow;
  private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
  private final Runnable refresh = new Runnable() {
    @Override public void run() {
      if (alive && slotsBox != null) { paintSlots(); handler.postDelayed(this, 60000); }
    }
  };

  public ScheduleScreen(PhoneApp app) { this.app = app; }

  @Override public View build() {
    Context c = app.activity;
    initWeek();
    scroll = app.pageScroll();
    column = new LinearLayout(c);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(0, 0, 0, Theme.dp(c, 36) + app.bottomInset);
    scroll.addView(column, new LinearLayout.LayoutParams(-1, -2));

    LinearLayout head = new LinearLayout(c);
    head.setOrientation(LinearLayout.VERTICAL);
    head.setPadding(Theme.dp(c, 16), Theme.dp(c, 22), Theme.dp(c, 16), 0);
    head.addView(Theme.bold(c, "Airing schedule", 25f, Theme.TEXT));
    TextView sub = Theme.medium(c, "Every episode this week, in your time zone (" + java.util.TimeZone.getDefault().getID() + ").", 12.5f, Theme.TEXT2);
    sub.setPadding(0, Theme.dp(c, 8), 0, 0);
    head.addView(sub);

    weekNav = Theme.row(c);
    weekNav.setPadding(0, Theme.dp(c, 14), 0, 0);
    weekNav.addView(Theme.iconButton(c, R.drawable.ic_k_left, 34, 15, Theme.BG1, Theme.LINE, Theme.TEXT, v -> changeWeek(-1)));
    weekLabel = Theme.bold(c, "", 14f, Theme.TEXT);
    weekLabel.setPadding(Theme.dp(c, 12), 0, Theme.dp(c, 12), 0);
    weekNav.addView(weekLabel);
    weekNav.addView(Theme.iconButton(c, R.drawable.ic_k_right, 34, 15, Theme.BG1, Theme.LINE, Theme.TEXT, v -> changeWeek(1)));
    head.addView(weekNav, new LinearLayout.LayoutParams(-1, -2));
    column.addView(head, new LinearLayout.LayoutParams(-1, -2));

    // Day cards.
    android.widget.HorizontalScrollView hs = new android.widget.HorizontalScrollView(c);
    hs.setHorizontalScrollBarEnabled(false);
    hs.setClipToPadding(false);
    hs.setPadding(Theme.dp(c, 16), Theme.dp(c, 14), Theme.dp(c, 16), 0);
    dayRow = Theme.row(c);
    hs.addView(dayRow, new android.widget.HorizontalScrollView.LayoutParams(-2, -2));
    column.addView(hs, new LinearLayout.LayoutParams(-1, -2));

    toolsRow = Theme.row(c);
    toolsRow.setPadding(Theme.dp(c, 16), Theme.dp(c, 14), Theme.dp(c, 16), Theme.dp(c, 6));
    countView = Theme.medium(c, "Loading.", 12f, Theme.TEXT2);
    toolsRow.addView(countView, new LinearLayout.LayoutParams(0, -2, 1f));
    toolsRow.addView(Theme.medium(c, "Only my list", 12f, Theme.TEXT2));
    toolsRow.addView(Theme.hspacer(c, 6));
    toolsRow.addView(switchView(c, mine, v -> { mine = v; paintSlots(); paintDays(); }));
    column.addView(toolsRow, new LinearLayout.LayoutParams(-1, -2));

    slotsBox = new LinearLayout(c);
    slotsBox.setOrientation(LinearLayout.VERTICAL);
    slotsBox.setPadding(Theme.dp(c, 16), Theme.dp(c, 8), Theme.dp(c, 16), 0);
    column.addView(slotsBox, new LinearLayout.LayoutParams(-1, -2));

    loadWeek();
    handler.postDelayed(refresh, 60000);
    return scroll;
  }

  private void initWeek() {
    Calendar now = Calendar.getInstance();
    Calendar monday = Calendar.getInstance();
    monday.setTime(now.getTime());
    monday.set(Calendar.HOUR_OF_DAY, 0); monday.set(Calendar.MINUTE, 0); monday.set(Calendar.SECOND, 0); monday.set(Calendar.MILLISECOND, 0);
    int dow = (monday.get(Calendar.DAY_OF_WEEK) + 5) % 7; // Monday = 0
    monday.add(Calendar.DAY_OF_MONTH, -dow + offset * 7);
    start = monday;
    days = new Calendar[7];
    todayIdx = -1;
    for (int i = 0; i < 7; i++) {
      Calendar d = (Calendar) monday.clone();
      d.add(Calendar.DAY_OF_MONTH, i);
      days[i] = d;
      if (d.get(Calendar.YEAR) == now.get(Calendar.YEAR) && d.get(Calendar.DAY_OF_YEAR) == now.get(Calendar.DAY_OF_YEAR)) todayIdx = i;
    }
    if (day < 0 || day > 6) day = Math.max(0, todayIdx);
    if (day > 6) day = 0;
  }

  private void changeWeek(int delta) {
    offset = Math.max(-8, Math.min(8, offset + delta));
    initWeek();
    day = Math.max(0, todayIdx);
    if (day > 6) day = 0;
    loadWeek();
  }

  private void loadWeek() {
    Context c = app.activity;
    updateWeekLabel();
    paintDays();
    byDay.clear();
    for (int i = 0; i < 7; i++) byDay.add(new ArrayList<>());
    slotsBox.removeAllViews();
    LinearLayout loading = new LinearLayout(c);
    loading.setGravity(Gravity.CENTER);
    loading.setPadding(0, Theme.dp(c, 30), 0, 0);
    loading.addView(new android.widget.ProgressBar(c));
    slotsBox.addView(loading, new LinearLayout.LayoutParams(-1, -2));
    long from = start.getTimeInMillis() / 1000L;
    long to = from + 7 * 86400L;
    final int seq = ++loadSeq;
    app.api.get("/api/schedule?from=" + from + "&to=" + to, new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive || seq != loadSeq) return;
        JSONArray arr = value instanceof JSONObject ? ((JSONObject) value).optJSONArray("schedules") : null;
        byDay.clear();
        for (int i = 0; i < 7; i++) byDay.add(new ArrayList<>());
        long startMs = start.getTimeInMillis();
        if (arr != null) {
          for (int i = 0; i < arr.length(); i++) {
            JSONObject s = arr.optJSONObject(i);
            if (s == null) continue;
            long t = s.optLong("airingAt", 0) * 1000L;
            int idx = (int) Math.floor((t - startMs) / 86400000.0);
            idx = Math.max(0, Math.min(6, idx));
            byDay.get(idx).add(s);
          }
        }
        for (List<JSONObject> list : byDay) list.sort((a, b) -> Long.compare(a.optLong("airingAt", 0), b.optLong("airingAt", 0)));
        paintDays();
        paintSlots();
      }
      @Override public void fail(String message) {
        if (!alive || seq != loadSeq) return;
        slotsBox.removeAllViews();
        TextView t = Theme.medium(c, "Couldn't load the schedule.\n" + message, 13f, Theme.TEXT2);
        t.setGravity(Gravity.CENTER);
        t.setPadding(Theme.dp(c, 20), Theme.dp(c, 40), Theme.dp(c, 20), 0);
        slotsBox.addView(t);
      }
    });
  }

  private int loadSeq = 0;

  private void updateWeekLabel() {
    SimpleDateFormat f = new SimpleDateFormat("MMM d", Locale.getDefault());
    weekLabel.setText(f.format(days[0].getTime()) + " - " + f.format(days[6].getTime()));
  }

  private void paintDays() {
    Context c = app.activity;
    dayRow.removeAllViews();
    SimpleDateFormat wd = new SimpleDateFormat("EEE", Locale.getDefault());
    for (int i = 0; i < 7; i++) {
      final int idx = i;
      boolean on = i == day;
      LinearLayout card = new LinearLayout(c);
      card.setOrientation(LinearLayout.VERTICAL);
      card.setGravity(Gravity.CENTER_HORIZONTAL);
      card.setPadding(Theme.dp(c, 12), Theme.dp(c, 10), Theme.dp(c, 12), Theme.dp(c, 10));
      card.setBackground(on ? Theme.round(Theme.TEXT, 14, c) : Theme.roundStroke(Theme.BG1, 14, Theme.LINE, 1, c));
      LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(Theme.dp(c, 76), -2);
      lp.setMargins(0, 0, Theme.dp(c, 8), 0);
      card.setLayoutParams(lp);
      int fg = on ? Theme.PRIMARY_FG : Theme.TEXT;
      int fg2 = on ? 0xAA242424 : Theme.TEXT2;
      TextView small = Theme.medium(c, i == todayIdx ? "Today" : wd.format(days[i].getTime()), 10.5f, fg2);
      card.addView(small);
      TextView num = Theme.bold(c, String.valueOf(days[i].get(Calendar.DAY_OF_MONTH)), 17f, fg);
      num.setPadding(0, Theme.dp(c, 3), 0, Theme.dp(c, 3));
      card.addView(num);
      int count = 0;
      if (i < byDay.size()) for (JSONObject s : byDay.get(i)) {
        JSONObject m = s.optJSONObject("media");
        if (mine && (m == null || !app.store.inList(m.optInt("id")))) continue;
        count++;
      }
      TextView n = Theme.medium(c, count + (count == 1 ? " show" : " shows"), 9.5f, fg2);
      Theme.single(n);
      card.addView(n);
      card.setOnClickListener(v -> {
        day = idx;
        paintDays();
        paintSlots();
      });
      if (on && i == todayIdx) {
        FrameLayout wrap = new FrameLayout(c);
        wrap.setLayoutParams(lp);
        card.setLayoutParams(new FrameLayout.LayoutParams(Theme.dp(c, 76), -2));
        wrap.addView(card);
        View dot = new View(c);
        dot.setBackground(Theme.circle(Theme.LIVE, c));
        FrameLayout.LayoutParams dlp = new FrameLayout.LayoutParams(Theme.dp(c, 5), Theme.dp(c, 5), Gravity.TOP | Gravity.RIGHT);
        dlp.setMargins(0, Theme.dp(c, 7), Theme.dp(c, 7), 0);
        wrap.addView(dot, dlp);
        dayRow.addView(wrap);
      } else {
        dayRow.addView(card, lp);
      }
    }
  }

  private void paintSlots() {
    if (slotsBox == null || byDay.isEmpty()) return;
    Context c = app.activity;
    List<JSONObject> all = byDay.get(day);
    List<JSONObject> items = new ArrayList<>();
    for (JSONObject s : all) {
      JSONObject m = s.optJSONObject("media");
      if (mine && (m == null || !app.store.inList(m.optInt("id")))) continue;
      items.add(s);
    }
    SimpleDateFormat longDate = new SimpleDateFormat("EEEE, MMMM d", Locale.getDefault());
    countView.setText(items.size() + (items.size() == 1 ? " episode" : " episodes") + " on " + longDate.format(days[day].getTime()));
    slotsBox.removeAllViews();
    if (items.isEmpty()) {
      LinearLayout box = new LinearLayout(c);
      box.setOrientation(LinearLayout.VERTICAL);
      box.setGravity(Gravity.CENTER);
      box.setPadding(0, Theme.dp(c, 30), 0, Theme.dp(c, 30));
      Theme.FrameIcon bubble = new Theme.FrameIcon(c);
      bubble.setBackground(Theme.roundStroke(Theme.BG1, 16, Theme.LINE, 1, c));
      bubble.addView(Theme.iconNoLp(c, R.drawable.ic_k_calendar, 20, Theme.TEXT2), new FrameLayout.LayoutParams(Theme.dp(c, 20), Theme.dp(c, 20), Gravity.CENTER));
      LinearLayout wrap = new LinearLayout(c);
      wrap.setGravity(Gravity.CENTER);
      wrap.addView(bubble, new LinearLayout.LayoutParams(Theme.dp(c, 54), Theme.dp(c, 54)));
      box.addView(wrap);
      TextView t = Theme.bold(c, mine ? "Nothing from your list" : "Nothing airs this day", 16f, Theme.TEXT);
      t.setGravity(Gravity.CENTER);
      t.setPadding(0, Theme.dp(c, 12), 0, 0);
      box.addView(t);
      TextView p = Theme.medium(c, mine ? "None of the shows on your list air on this day. Turn off \"Only my list\" to see everything."
          : "Pick another day, or check next week.", 13f, Theme.TEXT2);
      p.setGravity(Gravity.CENTER);
      p.setPadding(Theme.dp(c, 16), Theme.dp(c, 6), Theme.dp(c, 16), 0);
      box.addView(p);
      slotsBox.addView(box, new LinearLayout.LayoutParams(-1, -2));
      return;
    }
    SimpleDateFormat tf = new SimpleDateFormat("h:mm a", Locale.getDefault());
    long nowMs = System.currentTimeMillis();
    for (JSONObject s : items) {
      JSONObject m = s.optJSONObject("media");
      if (m == null) continue;
      boolean inList = app.store.inList(m.optInt("id"));
      long atMs = s.optLong("airingAt", 0) * 1000L;
      boolean aired = atMs <= nowMs;
      LinearLayout row = Theme.row(c);
      row.setGravity(Gravity.CENTER_VERTICAL);
      row.setBackground(Theme.roundStroke(Theme.BG1, 14, Theme.LINE, 1, c));
      row.setPadding(Theme.dp(c, 12), Theme.dp(c, 12), Theme.dp(c, 12), Theme.dp(c, 12));
      LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(-1, -2);
      rlp.setMargins(0, 0, 0, Theme.dp(c, 10));
      row.setLayoutParams(rlp);

      TextView time = Theme.bold(c, tf.format(new Date(atMs)), 12f, Theme.TEXT);
      time.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 66), -2));
      row.addView(time);

      ImageView cover = new ImageView(c);
      cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
      String imgUrl = Media.poster(m);
      if (imgUrl.isEmpty()) imgUrl = Media.big(m);
      Img.load(cover, app.abs(imgUrl), Theme.dp(c, 44));
      cover.setBackground(Theme.round(Theme.BG2, 10, c));
      Theme.roundClip(cover, 10, c);
      row.addView(cover, new LinearLayout.LayoutParams(Theme.dp(c, 44), Theme.dp(c, 58)));

      LinearLayout col = new LinearLayout(c);
      col.setOrientation(LinearLayout.VERTICAL);
      col.setPadding(Theme.dp(c, 10), 0, Theme.dp(c, 6), 0);
      TextView title = Theme.bold(c, Media.name(m), 13f, Theme.TEXT);
      Theme.maxLines(title, 2);
      col.addView(title);
      TextView ep = Theme.medium(c, "Episode " + s.optInt("episode", 0)
          + (m.optInt("episodes", 0) > 0 ? " of " + m.optInt("episodes") : "")
          + (inList ? " · In your list" : ""), 11.5f, Theme.TEXT2);
      ep.setPadding(0, Theme.dp(c, 3), 0, Theme.dp(c, 5));
      col.addView(ep);
      long mins = (atMs - nowMs) / 60000L;
      TextView pill;
      if (mins <= 0) pill = Theme.chip(c, "Aired", 10.5f, Theme.TEXT2, 0x1AF8F8F8, Theme.LINE);
      else if (mins < 180) pill = Theme.chip(c, Media.relTime(s.optLong("airingAt", 0)), 10.5f, Theme.LIVE, 0x1AF1383E, 0x66F1383E);
      else pill = Theme.chip(c, Media.relTime(s.optLong("airingAt", 0)), 10.5f, Theme.TEXT, 0x1AF8F8F8, Theme.LINE);
      col.addView(pill, Theme.wrap());
      row.addView(col, new LinearLayout.LayoutParams(0, -2, 1f));

      row.setOnClickListener(v -> {
        if (aired) app.openWatch(m.optInt("id"), s.optInt("episode", 1), 0);
        else app.openAnime(m.optInt("id"), null);
      });
      slotsBox.addView(row);
    }
  }

  /** Small pill-shaped switch that matches the web switch on phone. */
  private View switchView(Context c, boolean checked, java.util.function.Consumer<Boolean> onChange) {
    FrameLayout track = new FrameLayout(c);
    final boolean[] state = {checked};
    final View[] thumb = new View[1];
    Runnable paint = () -> {
      track.setBackground(Theme.round(state[0] ? Theme.TEXT : 0x33F8F8F8, 999, c));
      FrameLayout.LayoutParams tlp = (FrameLayout.LayoutParams) thumb[0].getLayoutParams();
      tlp.gravity = state[0] ? (Gravity.CENTER_VERTICAL | Gravity.RIGHT) : (Gravity.CENTER_VERTICAL | Gravity.LEFT);
      tlp.setMargins(Theme.dp(c, 3), 0, Theme.dp(c, 3), 0);
      thumb[0].setLayoutParams(tlp);
      thumb[0].setBackground(Theme.circle(state[0] ? Theme.PRIMARY_FG : Theme.TEXT2, c));
    };
    thumb[0] = new View(c);
    track.addView(thumb[0], new FrameLayout.LayoutParams(Theme.dp(c, 14), Theme.dp(c, 14)));
    track.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 40), Theme.dp(c, 22)));
    paint.run();
    track.setOnClickListener(v -> {
      state[0] = !state[0];
      paint.run();
      onChange.accept(state[0]);
    });
    return track;
  }

  @Override public void onLeave() {
    alive = false;
    handler.removeCallbacks(refresh);
  }

  @Override public void onShown() {
    alive = true;
    if (byDay.size() == 7) paintDays();
  }

  @Override public void onInsets() {
    if (column != null) column.setPadding(0, 0, 0, Theme.dp(app.activity, 36) + app.bottomInset);
  }
}
