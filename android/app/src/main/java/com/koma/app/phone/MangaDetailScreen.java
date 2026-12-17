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
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Manga details: cover, facts, description, resume button and the chapter list. */
public final class MangaDetailScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private final String mangaId;
  private ScrollView scroll;
  private LinearLayout column;
  private boolean alive = true;
  private JSONObject manga;
  private JSONArray chapters = new JSONArray();
  private boolean oldestFirst = false;
  private LinearLayout chapterList;

  public MangaDetailScreen(PhoneApp app, String mangaId) {
    this.app = app;
    this.mangaId = mangaId;
  }

  @Override public View build() {
    Context c = app.activity;
    scroll = app.pageScroll();
    column = new LinearLayout(c);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(0, 0, 0, Theme.dp(c, 40) + app.bottomInset);
    scroll.addView(column, new LinearLayout.LayoutParams(-1, -2));
    LinearLayout loading = new LinearLayout(c);
    loading.setGravity(Gravity.CENTER);
    loading.setPadding(0, Theme.dp(c, 90), 0, 0);
    loading.addView(new android.widget.ProgressBar(c));
    column.addView(loading, new LinearLayout.LayoutParams(-1, -2));

    final int[] pending = {2};
    final Runnable done = () -> { if (--pending[0] == 0 && alive) render(); };
    app.api.get("/api/manga/" + mangaId, new Api.Cb() {
      @Override public void ok(Object value) { if (value instanceof JSONObject) manga = (JSONObject) value; done.run(); }
      @Override public void fail(String message) { done.run(); }
    });
    app.api.get("/api/manga/" + mangaId + "/chapters", new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONArray arr = ((JSONObject) value).optJSONArray("chapters");
          if (arr != null) chapters = arr;
        }
        done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
    return scroll;
  }

  @Override public void onLeave() { alive = false; }

  @Override public void onShown() { alive = true; if (manga != null && chapterList != null) paintChapters(); }

  @Override public void onInsets() {
    if (column != null) column.setPadding(0, 0, 0, Theme.dp(app.activity, 40) + app.bottomInset);
  }

  private void render() {
    if (!alive || manga == null) return;
    Context c = app.activity;
    column.removeAllViews();
    JSONObject m = manga;
    LinearLayout head = new LinearLayout(c);
    head.setOrientation(LinearLayout.VERTICAL);
    head.setPadding(Theme.dp(c, 16), Theme.dp(c, 18), Theme.dp(c, 16), 0);

    FrameLayout poster = new FrameLayout(c);
    Theme.roundClip(poster, 12, c);
    poster.setBackground(Theme.round(Theme.BG1, 12, c));
    poster.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 124), Theme.dp(c, 186)));
    ImageView cover = new ImageView(c);
    cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
    Img.load(cover, app.abs(Media.str(m, "cover", Media.str(m, "coverSmall", ""))), Theme.dp(c, 124));
    poster.addView(cover, new FrameLayout.LayoutParams(-1, -1));
    head.addView(poster);

    LinearLayout crumbs = Theme.row(c);
    crumbs.setPadding(0, Theme.dp(c, 16), 0, 0);
    TextView mg = Theme.medium(c, "Manga", 11.5f, Theme.TEXT2);
    mg.setOnClickListener(v -> { app.openMangaList(); });
    crumbs.addView(mg);
    crumbs.addView(Theme.iconNoLp(c, R.drawable.ic_k_right, 11, Theme.TEXT2));
    TextView here = Theme.medium(c, Media.str(m, "title", ""), 11.5f, Theme.TEXT2);
    Theme.single(here);
    here.setPadding(Theme.dp(c, 4), 0, 0, 0);
    crumbs.addView(here, new LinearLayout.LayoutParams(0, -2, 1f));
    head.addView(crumbs);

    TextView h1 = Theme.bold(c, Media.str(m, "title", ""), 25f, Theme.TEXT);
    h1.setPadding(0, Theme.dp(c, 10), 0, 0);
    head.addView(h1);
    String alt = Media.str(m, "altTitle", "");
    if (!alt.isEmpty()) {
      TextView a = Theme.medium(c, alt, 13f, Theme.TEXT2);
      a.setPadding(0, Theme.dp(c, 4), 0, 0);
      head.addView(a);
    }

    FlowLayout chips = new FlowLayout(c);
    chips.setGaps(Theme.dp(c, 7), Theme.dp(c, 7));
    chips.setPadding(0, Theme.dp(c, 12), 0, 0);
    chips.addView(factChip(c, "Manga", R.drawable.ic_k_book));
    String status = Media.str(m, "status", "");
    if (!status.isEmpty()) {
      TextView sc = Theme.bold(c, Media.cap(status), 12f, "ongoing".equals(status) ? Theme.LIVE : Theme.TEXT);
      LinearLayout chip = Theme.row(c);
      chip.setBackground(Theme.roundStroke(0x0DF8F8F8, 999, Theme.LINE, 1, c));
      chip.setPadding(Theme.dp(c, 10), Theme.dp(c, 6), Theme.dp(c, 10), Theme.dp(c, 6));
      chip.addView(sc);
      chips.addView(chip);
    }
    if (m.optInt("year", 0) > 0) chips.addView(factChip(c, String.valueOf(m.optInt("year")), 0));
    String last = Media.str(m, "lastChapter", "");
    if (!last.isEmpty()) chips.addView(factChip(c, "Chapter " + last, 0));
    JSONArray tags = m.optJSONArray("tags");
    if (tags != null) for (int i = 0; i < Math.min(6, tags.length()); i++) {
      String tg = tags.optString(i);
      if (!tg.isEmpty()) chips.addView(factChip(c, tg, 0));
    }
    head.addView(chips, new LinearLayout.LayoutParams(-1, -2));

    String desc = Media.str(m, "description", "").replaceAll("\\s*\\n+\\s*", " ");
    if (!desc.isEmpty()) {
      TextView syn = Theme.medium(c, desc, 13.5f, Theme.TEXT2);
      syn.setLineSpacing(Theme.dpf(c, 4), 1f);
      syn.setMaxLines(4);
      syn.setEllipsize(android.text.TextUtils.TruncateAt.END);
      syn.setPadding(0, Theme.dp(c, 14), 0, 0);
      syn.setOnClickListener(v -> {
        if (syn.getMaxLines() == 4) { syn.setMaxLines(50); syn.setEllipsize(null); }
        else { syn.setMaxLines(4); syn.setEllipsize(android.text.TextUtils.TruncateAt.END); }
      });
      head.addView(syn);
    }

    JSONObject saved = app.store.mangaProgress(mangaId);
    JSONObject resume = null;
    if (saved != null && !saved.optString("chapterId", "").isEmpty()) {
      for (int i = 0; i < chapters.length(); i++) {
        JSONObject ch = chapters.optJSONObject(i);
        if (ch != null && saved.optString("chapterId").equals(ch.optString("id"))) { resume = ch; break; }
      }
      if (resume == null) resume = saved;
    }
    JSONObject first = chapters.length() > 0 ? chapters.optJSONObject(chapters.length() - 1) : null;
    JSONObject start = resume != null ? resume : first;

    FlowLayout actions = new FlowLayout(c);
    actions.setGaps(Theme.dp(c, 8), Theme.dp(c, 8));
    actions.setPadding(0, Theme.dp(c, 16), 0, 0);
    if (start != null) {
      final String chId = start.optString("id", "");
      final int page = resume != null && saved != null ? saved.optInt("page", 1) : 1;
      String label = resume != null ? "Continue " + chapterLabel(resume)
          : chapters.length() > 1 ? "Start reading" : "Read now";
      actions.addView(Theme.button(c, label, R.drawable.ic_k_book, true, true, 0, v -> app.openReader(chId, page)));
    }
    LinearLayout chaptersBtn = Theme.button(c, chapters.length() + (chapters.length() == 1 ? " chapter" : " chapters"),
        R.drawable.ic_k_grid, false, true, 0, v -> {
          if (scroll != null && chapterList != null) scroll.smoothScrollTo(0, chapterList.getTop());
        });
    actions.addView(chaptersBtn);
    head.addView(actions, new LinearLayout.LayoutParams(-1, -2));
    column.addView(head, new LinearLayout.LayoutParams(-1, -2));

    // Chapters panel.
    LinearLayout panel = new LinearLayout(c);
    panel.setOrientation(LinearLayout.VERTICAL);
    panel.setBackground(Theme.roundStroke(Theme.BG1, 16, Theme.LINE, 1, c));
    panel.setPadding(Theme.dp(c, 14), Theme.dp(c, 14), Theme.dp(c, 14), Theme.dp(c, 10));
    LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(-1, -2);
    plp.setMargins(Theme.dp(c, 16), Theme.dp(c, 18), Theme.dp(c, 16), 0);
    column.addView(panel, plp);

    LinearLayout chHead = Theme.row(c);
    chHead.setGravity(Gravity.TOP);
    LinearLayout hcol = new LinearLayout(c);
    hcol.setOrientation(LinearLayout.VERTICAL);
    hcol.addView(Theme.bold(c, "Chapters", 17f, Theme.TEXT));
    TextView csub = Theme.medium(c, "English chapters available to read in Koma.", 11.5f, Theme.TEXT2);
    csub.setPadding(0, Theme.dp(c, 4), 0, 0);
    hcol.addView(csub);
    chHead.addView(hcol, new LinearLayout.LayoutParams(0, -2, 1f));
    if (chapters.length() > 1) {
      LinearLayout order = Theme.button(c, oldestFirst ? "Oldest first" : "Newest first", null, false, true, 0, v -> {
        oldestFirst = !oldestFirst;
        final int keep = scroll == null ? 0 : scroll.getScrollY();
        render();
        if (scroll != null) scroll.post(() -> scroll.scrollTo(0, keep));
      });
      chHead.addView(order);
    }
    panel.addView(chHead, new LinearLayout.LayoutParams(-1, -2));

    chapterList = new LinearLayout(c);
    chapterList.setOrientation(LinearLayout.VERTICAL);
    chapterList.setPadding(0, Theme.dp(c, 8), 0, 0);
    panel.addView(chapterList, new LinearLayout.LayoutParams(-1, -2));
    panelTop = panel.getTop();
    paintChapters();
  }

  private final java.util.Map<View, LinearLayout> orderTags = new java.util.HashMap<>();
  private final java.util.Map<View, LinearLayout> orderButtons = new java.util.HashMap<>();
  private int panelTop = 0;

  private LinearLayout factChip(Context c, String text, int iconRes) {
    LinearLayout chip = Theme.row(c);
    chip.setBackground(Theme.roundStroke(0x0DF8F8F8, 999, Theme.LINE, 1, c));
    chip.setPadding(Theme.dp(c, 10), Theme.dp(c, 6), Theme.dp(c, 10), Theme.dp(c, 6));
    if (iconRes != 0) {
      chip.addView(Theme.iconNoLp(c, iconRes, 11, Theme.TEXT2));
      chip.addView(Theme.hspacer(c, 5));
    }
    chip.addView(Theme.bold(c, text, 12f, Theme.TEXT));
    return chip;
  }

  private static String chapterLabel(JSONObject c) {
    String n = c == null ? "" : c.optString("chapter", "");
    return n.isEmpty() || "null".equals(n) ? "Oneshot" : "Chapter " + n;
  }

  private static String chapterDate(String v) {
    if (v == null || v.length() < 10) return "";
    try {
      Date d = new SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(v.substring(0, 10));
      return d == null ? "" : new SimpleDateFormat("MMM d, yyyy", Locale.getDefault()).format(d);
    } catch (Throwable ignored) { return ""; }
  }

  private void paintChapters() {
    if (chapterList == null) return;
    Context c = app.activity;
    chapterList.removeAllViews();
    List<JSONObject> ordered = new ArrayList<>();
    for (int i = 0; i < chapters.length(); i++) {
      JSONObject ch = chapters.optJSONObject(i);
      if (ch != null) ordered.add(ch);
    }
    if (oldestFirst) java.util.Collections.reverse(ordered);
    if (ordered.isEmpty()) {
      TextView none = Theme.medium(c, "No English chapters are available to read in Koma yet.", 13f, Theme.TEXT2);
      none.setGravity(Gravity.CENTER);
      none.setPadding(0, Theme.dp(c, 20), 0, Theme.dp(c, 20));
      chapterList.addView(none);
      return;
    }
    JSONObject saved = app.store.mangaProgress(mangaId);
    String startId = saved == null ? "" : saved.optString("chapterId", "");
    for (int i = 0; i < ordered.size(); i++) {
      final JSONObject ch = ordered.get(i);
      boolean read = app.store.mangaChapterRead(mangaId, ch.optString("id", ""));
      boolean current = ch.optString("id", "").equals(startId);
      LinearLayout row = Theme.row(c);
      row.setBackground(current ? Theme.round(Theme.BG2, 10, c) : null);
      row.setPadding(Theme.dp(c, 8), Theme.dp(c, 10), Theme.dp(c, 8), Theme.dp(c, 10));
      row.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
      TextView num = Theme.bold(c, chapterLabel(ch), 12.5f, read ? Theme.TEXT2 : Theme.TEXT);
      num.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 82), -2));
      row.addView(num);
      LinearLayout col = new LinearLayout(c);
      col.setOrientation(LinearLayout.VERTICAL);
      String title = Media.str(ch, "title", "");
      col.addView(Theme.bold(c, title.isEmpty() ? "Untitled chapter" : title, 12.5f, Theme.TEXT));
      String group = Media.str(ch, "group", "");
      String date = chapterDate(ch.optString("publishAt", ""));
      String small = (group.isEmpty() ? "" : group) + (group.isEmpty() || date.isEmpty() ? "" : " · ") + date;
      TextView sm = Theme.medium(c, small, 10.5f, Theme.TEXT2);
      sm.setPadding(0, Theme.dp(c, 3), 0, 0);
      Theme.single(sm);
      col.addView(sm);
      row.addView(col, new LinearLayout.LayoutParams(0, -2, 1f));
      if (read) row.addView(Theme.iconNoLp(c, R.drawable.ic_k_check, 14, Theme.TEXT2));
      else row.addView(Theme.iconNoLp(c, R.drawable.ic_k_right, 14, Theme.TEXT2));
      final String chId = ch.optString("id", "");
      row.setOnClickListener(v -> app.openReader(chId, 1));
      chapterList.addView(row);
      View line = new View(c);
      line.setBackgroundColor(Theme.LINE);
      chapterList.addView(line, new LinearLayout.LayoutParams(-1, 1));
    }
  }
}
