package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.graphics.Typeface;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Anime details: hero, personal take, tabs, episodes grid, cast and related titles. */
public final class AnimeScreen implements PhoneApp.Screen {
  private static final int PAGE = 50;
  private final PhoneApp app;
  private final int animeId;
  private final String route;
  private boolean alive = true;
  private ScrollView scroll;
  private LinearLayout column;
  private JSONObject anime;
  private JSONObject audioCounts;
  private JSONArray partEpisodes;
  private int partOffset = 0;
  private JSONArray schedule = new JSONArray();
  private String tab = "overview";
  private final List<String[]> tabDefs = new ArrayList<>();
  private LinearLayout tabRow;
  private LinearLayout panel;
  private LinearLayout takeBox;
  private int episodePage = -1;
  private int cardWidthDp = 170;

  public AnimeScreen(PhoneApp app, int animeId, String route) {
    this.app = app;
    this.animeId = animeId;
    this.route = route;
    android.net.Uri uri = android.net.Uri.parse(route);
    String t = uri.getQueryParameter("tab");
    if (t != null && !t.isEmpty()) tab = t;
  }

  @Override public View build() {
    Context c = app.activity;
    int screenDp = Math.round(c.getResources().getDisplayMetrics().widthPixels / c.getResources().getDisplayMetrics().density);
    cardWidthDp = (screenDp - 32 - 12) / 2;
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
    app.api.get("/api/anime/" + animeId, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) anime = (JSONObject) value;
        done.run();
      }
      @Override public void fail(String message) {
        if (alive) {
          column.removeAllViews();
          TextView t = Theme.medium(c, "Couldn't load this title.\n" + message, 13.5f, Theme.TEXT2);
          t.setGravity(Gravity.CENTER);
          t.setPadding(Theme.dp(c, 28), Theme.dp(c, 90), Theme.dp(c, 28), 0);
          column.addView(t, new LinearLayout.LayoutParams(-1, -2));
        }
        done.run();
      }
    });
    app.api.get("/api/audio?ids=" + animeId, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) audioCounts = ((JSONObject) value).optJSONObject("counts");
        done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
    // The streaming source's episode names and pictures load beside the page.
    app.api.get("/api/stream/episodes?anilistId=" + animeId + "&source=anikoto", 60000, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONObject d = (JSONObject) value;
          partEpisodes = d.optJSONArray("episodes");
          partOffset = d.optInt("offset", 0);
          if ("episodes".equals(tab) && alive && panel != null && !inFlight) showTab("episodes");
        }
      }
      @Override public void fail(String message) {}
    });
    app.api.get("/api/anime/" + animeId + "/episodes?page=1", new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONArray nodes = ((JSONObject) value).optJSONArray("nodes");
          if (nodes != null) schedule = nodes;
          if ("episodes".equals(tab) && alive && panel != null && !inFlight) showTab("episodes");
        }
      }
      @Override public void fail(String message) {}
    });
    return scroll;
  }

  private boolean inFlight = false;

  @Override public void onLeave() { alive = false; }

  @Override public void onInsets() {
    if (column != null) column.setPadding(0, 0, 0, Theme.dp(app.activity, 40) + app.bottomInset);
  }

  @Override public void onShown() {
    alive = true;
    if (anime != null && takeBox != null) refreshTake();
  }

  private void render() {
    if (!alive) return;
    Context c = app.activity;
    column.removeAllViews();
    if (anime == null) return;
    JSONObject a = anime;
    String title = Media.name(a);

    LinearLayout head = new LinearLayout(c);
    head.setOrientation(LinearLayout.VERTICAL);
    head.setPadding(Theme.dp(c, 16), Theme.dp(c, 18), Theme.dp(c, 16), 0);

    FrameLayout poster = new FrameLayout(c);
    Theme.roundClip(poster, 12, c);
    poster.setBackground(Theme.round(Theme.BG1, 12, c));
    poster.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 124), Theme.dp(c, 186)));
    ImageView cover = new ImageView(c);
    cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
    Img.load(cover, app.abs(Media.big(a).isEmpty() ? Media.poster(a) : Media.big(a)), Theme.dp(c, 124));
    poster.addView(cover, new FrameLayout.LayoutParams(-1, -1));
    head.addView(poster);

    // Breadcrumb.
    LinearLayout crumbs = Theme.row(c);
    crumbs.setPadding(0, Theme.dp(c, 16), 0, 0);
    TextView home = Theme.medium(c, "Home", 11.5f, Theme.TEXT2);
    home.setOnClickListener(v -> { app.openHome(); });
    crumbs.addView(home);
    crumbs.addView(Theme.iconNoLp(c, R.drawable.ic_k_right, 11, Theme.TEXT2));
    TextView fmtCrumb = Theme.medium(c, Media.pretty(a.optString("format", "")) .isEmpty() ? "Anime" : Media.pretty(a.optString("format")), 11.5f, Theme.TEXT2);
    fmtCrumb.setPadding(Theme.dp(c, 4), 0, Theme.dp(c, 4), 0);
    fmtCrumb.setOnClickListener(v -> app.openBrowse("format=" + a.optString("format", "")));
    crumbs.addView(fmtCrumb);
    crumbs.addView(Theme.iconNoLp(c, R.drawable.ic_k_right, 11, Theme.TEXT2));
    TextView here = Theme.medium(c, title, 11.5f, Theme.TEXT2);
    Theme.single(here);
    here.setPadding(Theme.dp(c, 4), 0, 0, 0);
    crumbs.addView(here, new LinearLayout.LayoutParams(0, -2, 1f));
    head.addView(crumbs);

    TextView h1 = Theme.bold(c, title, 26f, Theme.TEXT);
    h1.setPadding(0, Theme.dp(c, 10), 0, 0);
    head.addView(h1);
    String romaji = Media.romaji(a), nativeT = Media.nativeTitle(a);
    if (!romaji.isEmpty() && !romaji.equals(title)) {
      TextView alt = Theme.medium(c, romaji + (!nativeT.isEmpty() ? " · " + nativeT : ""), 13f, Theme.TEXT2);
      alt.setPadding(0, Theme.dp(c, 4), 0, 0);
      head.addView(alt);
    } else if (!nativeT.isEmpty() && !nativeT.equals(title)) {
      TextView alt = Theme.medium(c, nativeT, 13f, Theme.TEXT2);
      alt.setPadding(0, Theme.dp(c, 4), 0, 0);
      head.addView(alt);
    }

    // Fact chips.
    FlowLayout chips = new FlowLayout(c);
    chips.setGaps(Theme.dp(c, 7), Theme.dp(c, 7));
    chips.setPadding(0, Theme.dp(c, 12), 0, 0);
    String sc = Media.score(a);
    if (!sc.isEmpty()) {
      LinearLayout chip = factChip(c, null);
      chip.addView(Theme.iconNoLp(c, R.drawable.ic_k_star, 11, Theme.STAR));
      TextView t = Theme.bold(c, " " + sc, 12f, Theme.TEXT);
      chip.addView(t);
      chips.addView(chip);
    }
    String status = a.optString("status", "");
    if ("RELEASING".equals(status)) {
      LinearLayout chip = factChip(c, null);
      chip.addView(Theme.bold(c, "Airing", 12f, Theme.LIVE));
      chips.addView(chip);
    } else if (!status.isEmpty()) {
      LinearLayout chip = factChip(c, null);
      chip.addView(Theme.bold(c, Media.pretty(status), 12f, Theme.TEXT));
      chips.addView(chip);
    }
    if (!a.optString("format", "").isEmpty()) {
      LinearLayout chip = factChip(c, "MOVIE".equals(a.optString("format")) ? R.drawable.ic_k_film : R.drawable.ic_k_tv);
      chip.addView(Theme.bold(c, Media.pretty(a.optString("format")), 12f, Theme.TEXT));
      chips.addView(chip);
    }
    if (a.optInt("episodes", 0) > 0) {
      LinearLayout chip = factChip(c, null);
      chip.addView(Theme.bold(c, a.optInt("episodes") + " episodes", 12f, Theme.TEXT));
      chips.addView(chip);
    }
    if (!a.optString("season", "").isEmpty()) {
      final String s = a.optString("season", "");
      final int y = a.optInt("seasonYear", 0);
      LinearLayout chip = factChip(c, R.drawable.ic_k_calendar);
      chip.addView(Theme.bold(c, Media.seasonLabel(s, y), 12f, Theme.TEXT));
      chip.setOnClickListener(v -> app.openBrowse("season=" + s + "&year=" + y));
      chips.addView(chip);
    }
    Media.Audio aud = Media.Audio.from(audioCounts, animeId);
    if (aud.sub > 0 || aud.dub > 0) {
      if (aud.sub > 0) {
        LinearLayout chip = factChip(c, R.drawable.ic_k_cc);
        chip.addView(Theme.bold(c, String.valueOf(aud.sub), 12f, Theme.TEXT));
        chips.addView(chip);
      }
      if (aud.dub > 0) {
        LinearLayout chip = factChip(c, R.drawable.ic_k_mic);
        chip.addView(Theme.bold(c, String.valueOf(aud.dub), 12f, Theme.TEXT));
        chips.addView(chip);
      }
    }
    JSONArray rankings = a.optJSONArray("rankings");
    if (rankings != null && rankings.length() > 0) {
      JSONObject r = rankings.optJSONObject(0);
      if (r != null && r.optInt("rank", 0) > 0) {
        LinearLayout chip = factChip(c, R.drawable.ic_k_trophy);
        chip.addView(Theme.bold(c, "#" + r.optInt("rank") + " rated", 12f, Theme.TEXT));
        chips.addView(chip);
      }
    }
    for (String g : Media.genres(a)) {
      LinearLayout chip = factChip(c, null);
      chip.addView(Theme.bold(c, g, 12f, Theme.TEXT));
      chip.setOnClickListener(v -> app.openBrowse("genre=" + android.net.Uri.encode(g)));
      chips.addView(chip);
    }
    head.addView(chips, new LinearLayout.LayoutParams(-1, -2));

    String desc = Media.plain(a.optString("description", "")).replaceAll("\\s*\\n+\\s*", " ");
    if (!desc.isEmpty()) {
      TextView syn = Theme.medium(c, desc, 13.5f, Theme.TEXT2);
      syn.setLineSpacing(Theme.dpf(c, 4), 1f);
      syn.setMaxLines(4);
      syn.setEllipsize(android.text.TextUtils.TruncateAt.END);
      syn.setPadding(0, Theme.dp(c, 14), 0, 0);
      syn.setOnClickListener(v -> {
        if (syn.getMaxLines() == 4) { syn.setMaxLines(40); syn.setEllipsize(null); }
        else { syn.setMaxLines(4); syn.setEllipsize(android.text.TextUtils.TruncateAt.END); }
      });
      head.addView(syn);
    }

    // Actions.
    FlowLayout actions = new FlowLayout(c);
    actions.setGaps(Theme.dp(c, 8), Theme.dp(c, 8));
    actions.setPadding(0, Theme.dp(c, 16), 0, 0);
    boolean startable = !"NOT_YET_RELEASED".equals(status);
    if (startable) {
      JSONObject progress = app.store.progress(animeId);
      if (progress != null) {
        final int ep = progress.optInt("ep", 1);
        final int t = (int) Math.round(progress.optDouble("t", 0));
        int mins = t / 60, secs = t % 60;
        LinearLayout watch = Theme.button(c, String.format("Continue Episode %d at %d:%02d", ep, mins, secs),
            R.drawable.ic_k_play, true, true, 0, v -> app.openWatch(animeId, ep, t));
        actions.addView(watch);
        actions.addView(Theme.button(c, "Episode " + ep + " from start", null, false, true, 0,
            v -> app.openWatch(animeId, ep, 0)));
      } else {
        boolean seen = app.store.watchedCount(animeId) > 0;
        actions.addView(Theme.button(c, seen ? "Continue watching" : "Watch now", R.drawable.ic_k_play, true, true, 0,
            v -> app.openWatch(animeId, 1, 0)));
      }
    }
    actions.addView(listButton(c));
    JSONObject trailer = a.optJSONObject("trailer");
    if (trailer != null && "youtube".equals(trailer.optString("site")) && !trailer.optString("id", "").isEmpty()) {
      final String yt = trailer.optString("id");
      actions.addView(Theme.button(c, "Trailer", R.drawable.ic_k_film, false, true, 0,
          v -> app.openExternal("https://www.youtube.com/watch?v=" + yt)));
    }
    head.addView(actions, new LinearLayout.LayoutParams(-1, -2));

    takeBox = new LinearLayout(c);
    takeBox.setOrientation(LinearLayout.VERTICAL);
    takeBox.setBackground(Theme.roundStroke(Theme.BG1, 16, Theme.LINE, 1, c));
    takeBox.setPadding(Theme.dp(c, 14), Theme.dp(c, 14), Theme.dp(c, 14), Theme.dp(c, 14));
    LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(-1, -2);
    tlp.setMargins(0, Theme.dp(c, 18), 0, 0);
    head.addView(takeBox, tlp);
    fillTakeBox();
    column.addView(head, new LinearLayout.LayoutParams(-1, -2));

    // Tabs.
    buildTabs(c);
    panel = new LinearLayout(c);
    panel.setOrientation(LinearLayout.VERTICAL);
    panel.setPadding(Theme.dp(c, 16), Theme.dp(c, 14), Theme.dp(c, 16), 0);
    column.addView(panel, new LinearLayout.LayoutParams(-1, -2));
    showTab(tab);
  }

  private LinearLayout factChip(Context c, Integer iconRes) {
    LinearLayout chip = Theme.row(c);
    chip.setBackground(Theme.roundStroke(0x0DF8F8F8, 999, Theme.LINE, 1, c));
    chip.setPadding(Theme.dp(c, 10), Theme.dp(c, 6), Theme.dp(c, 10), Theme.dp(c, 6));
    if (iconRes != null) {
      chip.addView(Theme.iconNoLp(c, iconRes, 11, Theme.TEXT2));
      View sp = new View(c);
      sp.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 5), 1));
      chip.addView(sp);
    }
    return chip;
  }

  private LinearLayout listButton(Context c) {
    boolean inList = app.store.inList(animeId);
    LinearLayout btn = Theme.button(c, inList ? "In My list" : "My list",
        inList ? R.drawable.ic_k_check : R.drawable.ic_k_plus, false, true, 0, null);
    btn.setOnClickListener(v -> {
      boolean added = app.store.toggleList(animeId);
      app.toast(added ? "Added to My list" : "Removed from My list");
      ViewGroup parent = (ViewGroup) btn.getParent();
      if (parent != null) {
        int index = parent.indexOfChild(btn);
        LinearLayout next = listButton(c);
        parent.removeView(btn);
        parent.addView(next, index);
      }
    });
    return btn;
  }

  /* ---------- My take ---------- */

  private void fillTakeBox() {
    Context c = app.activity;
    takeBox.removeAllViews();
    LinearLayout head = Theme.row(c);
    LinearLayout hcol = new LinearLayout(c);
    hcol.setOrientation(LinearLayout.VERTICAL);
    hcol.addView(Theme.bold(c, "My take", 17f, Theme.TEXT));
    hcol.addView(Theme.medium(c, "private to this device", 11.5f, Theme.TEXT2));
    head.addView(hcol);
    takeBox.addView(head);

    JSONObject take = app.store.take(animeId);
    int score = take.optInt("score", 0);

    LinearLayout scoreRow = Theme.row(c);
    LinearLayout.LayoutParams srp = new LinearLayout.LayoutParams(-1, -2);
    srp.setMargins(0, Theme.dp(c, 12), 0, 0);
    TextView scoreLabel = Theme.bold(c, "SCORE", 10.5f, Theme.TEXT2);
    scoreLabel.setLetterSpacing(0.08f);
    scoreRow.addView(scoreLabel);
    scoreRow.addView(Theme.hspacer(c, 10));
    for (int i = 1; i <= 10; i++) {
      final int star = i;
      ImageView icon = Theme.iconNoLp(c, R.drawable.ic_k_star, 19, i <= score ? Theme.STAR : 0x55F8F8F8);
      LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(Theme.dp(c, 21), Theme.dp(c, 21));
      slp.setMargins(0, 0, Theme.dp(c, 3), 0);
      icon.setLayoutParams(slp);
      icon.setOnClickListener(v -> {
        JSONObject t = app.store.take(animeId);
        try {
          int current = t.optInt("score", 0);
          t.put("score", current == star ? 0 : star);
          ensureTakeFields(t);
          app.store.saveTake(animeId, t);
        } catch (Exception ignored) {}
        fillTakeBox();
      });
      scoreRow.addView(icon);
    }
    takeBox.addView(scoreRow);

    LinearLayout rewatchRow = Theme.row(c);
    LinearLayout.LayoutParams rrp = new LinearLayout.LayoutParams(-1, -2);
    rrp.setMargins(0, Theme.dp(c, 10), 0, 0);
    TextView rl = Theme.bold(c, "REWATCHES", 10.5f, Theme.TEXT2);
    rl.setLetterSpacing(0.08f);
    rewatchRow.addView(rl);
    rewatchRow.addView(Theme.hspacer(c, 12));
    final int rew = take.optInt("rewatch", 0);
    LinearLayout minusBtn = stepperButton(c, "-", v -> changeRewatch(-1));
    LinearLayout plusBtn = stepperButton(c, "+", v -> changeRewatch(1));
    rewatchRow.addView(minusBtn);
    TextView rv = Theme.bold(c, String.valueOf(rew), 14f, Theme.TEXT);
    rv.setPadding(Theme.dp(c, 12), 0, Theme.dp(c, 12), 0);
    rewatchRow.addView(rv);
    rewatchRow.addView(plusBtn);
    takeBox.addView(rewatchRow);

    // Tags.
    LinearLayout tagsRow = Theme.row(c);
    tagsRow.setGravity(Gravity.TOP);
    LinearLayout.LayoutParams trp = new LinearLayout.LayoutParams(-1, -2);
    trp.setMargins(0, Theme.dp(c, 10), 0, 0);
    TextView tl = Theme.bold(c, "TAGS", 10.5f, Theme.TEXT2);
    tl.setLetterSpacing(0.08f);
    tagsRow.addView(tl);
    tagsRow.addView(Theme.hspacer(c, 12));
    FlowLayout tagFlow = new FlowLayout(c);
    tagFlow.setGaps(Theme.dp(c, 6), Theme.dp(c, 6));
    JSONArray tags = take.optJSONArray("tags");
    if (tags != null) {
      for (int i = 0; i < tags.length(); i++) {
        String tg = tags.optString(i);
        LinearLayout chip = Theme.row(c);
        chip.setBackground(Theme.roundStroke(Theme.BG2, 999, Theme.LINE, 1, c));
        chip.setPadding(Theme.dp(c, 8), Theme.dp(c, 3), Theme.dp(c, 8), Theme.dp(c, 3));
        chip.addView(Theme.bold(c, tg, 11.5f, Theme.TEXT));
        final String tagName = tg;
        chip.setOnClickListener(v -> removeTag(tagName));
        tagFlow.addView(chip);
      }
    }
    final EditText tagInput = new EditText(c);
    tagInput.setBackground(null);
    tagInput.setHint("add tag");
    tagInput.setHintTextColor(Theme.TEXT2);
    tagInput.setTextColor(Theme.TEXT);
    tagInput.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 12f);
    tagInput.setSingleLine(true);
    tagInput.setInputType(InputType.TYPE_CLASS_TEXT);
    tagInput.setImeOptions(EditorInfo.IME_ACTION_DONE);
    tagInput.setMinWidth(Theme.dp(c, 90));
    tagInput.setPadding(0, 0, 0, 0);
    tagInput.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 96), Theme.dp(c, 28)));
    tagInput.setOnEditorActionListener((v, actionId, event) -> {
      addTag(tagInput.getText().toString());
      tagInput.setText("");
      return true;
    });
    tagFlow.addView(tagInput);
    tagsRow.addView(tagFlow, new LinearLayout.LayoutParams(0, -2, 1f));
    takeBox.addView(tagsRow, trp);

    EditText note = new EditText(c);
    note.setBackground(Theme.roundStroke(Theme.BG2, 10, Theme.LINE, 1, c));
    note.setPadding(Theme.dp(c, 12), Theme.dp(c, 10), Theme.dp(c, 12), Theme.dp(c, 10));
    note.setHint("A private note - what landed, where you dropped it.");
    note.setHintTextColor(Theme.TEXT2);
    note.setTextColor(Theme.TEXT);
    note.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 12.5f);
    note.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
    note.setMinLines(2);
    note.setMaxLines(5);
    note.setText(take.optString("note", ""));
    LinearLayout.LayoutParams nlp = new LinearLayout.LayoutParams(-1, -2);
    nlp.setMargins(0, Theme.dp(c, 10), 0, 0);
    takeBox.addView(note, nlp);
    note.addTextChangedListener(new TextWatcher() {
      private final Runnable save = () -> {
        JSONObject t = app.store.take(animeId);
        try {
          t.put("note", note.getText().toString());
          ensureTakeFields(t);
          app.store.saveTake(animeId, t);
        } catch (Exception ignored) {}
      };
      @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
      @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
      @Override public void afterTextChanged(Editable s) {
        note.removeCallbacks(save);
        note.postDelayed(save, 500);
      }
    });
  }

  private LinearLayout stepperButton(Context c, String label, View.OnClickListener click) {
    LinearLayout b = Theme.row(c);
    b.setGravity(Gravity.CENTER);
    b.setBackground(Theme.roundStroke(Theme.BG2, 999, Theme.LINE, 1, c));
    b.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 30), Theme.dp(c, 26)));
    TextView t = Theme.bold(c, label, 14f, Theme.TEXT);
    b.addView(t);
    b.setOnClickListener(click);
    return b;
  }

  private void ensureTakeFields(JSONObject t) throws Exception {
    if (!t.has("score")) t.put("score", 0);
    if (!t.has("rewatch")) t.put("rewatch", 0);
    if (!t.has("note")) t.put("note", "");
    if (!t.has("tags")) t.put("tags", new JSONArray());
  }

  private void refreshTake() {
    if (takeBox != null) fillTakeBox();
  }

  private void changeRewatch(int by) {
    JSONObject t = app.store.take(animeId);
    try {
      ensureTakeFields(t);
      t.put("rewatch", Math.max(0, t.optInt("rewatch", 0) + by));
      app.store.saveTake(animeId, t);
    } catch (Exception ignored) {}
    fillTakeBox();
  }

  private void addTag(String raw) {
    String tg = raw == null ? "" : raw.trim();
    if (tg.isEmpty()) return;
    JSONObject t = app.store.take(animeId);
    try {
      ensureTakeFields(t);
      JSONArray tags = t.optJSONArray("tags");
      JSONArray next = new JSONArray();
      boolean exists = false;
      for (int i = 0; i < tags.length(); i++) {
        if (tg.equalsIgnoreCase(tags.optString(i))) exists = true;
        if (next.length() < 8) next.put(tags.optString(i));
      }
      if (!exists && next.length() < 8) next.put(tg);
      t.put("tags", next);
      app.store.saveTake(animeId, t);
    } catch (Exception ignored) {}
    fillTakeBox();
  }

  private void removeTag(String tg) {
    JSONObject t = app.store.take(animeId);
    try {
      ensureTakeFields(t);
      JSONArray tags = t.optJSONArray("tags");
      JSONArray next = new JSONArray();
      for (int i = 0; i < tags.length(); i++) if (!tg.equals(tags.optString(i))) next.put(tags.optString(i));
      t.put("tags", next);
      app.store.saveTake(animeId, t);
    } catch (Exception ignored) {}
    fillTakeBox();
  }

  /* ---------- tabs ---------- */

  private void buildTabs(Context c) {
    tabDefs.clear();
    JSONObject a = anime;
    tabDefs.add(new String[]{"overview", "Overview", ""});
    int epCount = a.optInt("episodes", 0);
    tabDefs.add(new String[]{"episodes", "Episodes", epCount > 0 ? String.valueOf(epCount) : ""});
    JSONArray rel = relationsAnime(a);
    if (rel.length() > 0) tabDefs.add(new String[]{"order", "Watch order", ""});
    JSONArray cast = a.optJSONObject("characters") == null ? null : a.optJSONObject("characters").optJSONArray("edges");
    if (cast != null && cast.length() > 0) tabDefs.add(new String[]{"characters", "Characters", String.valueOf(cast.length())});
    JSONArray recs = a.optJSONObject("recommendations") == null ? null : a.optJSONObject("recommendations").optJSONArray("nodes");
    int relatedCount = rel.length() + (recs == null ? 0 : recs.length());
    if (relatedCount > 0) tabDefs.add(new String[]{"related", "Related", String.valueOf(relatedCount)});
    boolean found = false;
    for (String[] t : tabDefs) if (t[0].equals(tab)) found = true;
    if (!found) tab = "overview";

    android.widget.HorizontalScrollView hs = new android.widget.HorizontalScrollView(c);
    hs.setHorizontalScrollBarEnabled(false);
    hs.setClipToPadding(false);
    hs.setPadding(Theme.dp(c, 12), Theme.dp(c, 8), Theme.dp(c, 12), 0);
    tabRow = new LinearLayout(c);
    tabRow.setOrientation(LinearLayout.HORIZONTAL);
    hs.addView(tabRow, new android.widget.HorizontalScrollView.LayoutParams(-2, -2));
    for (String[] t : tabDefs) {
      final String key = t[0];
      LinearLayout tabView = new LinearLayout(c);
      tabView.setOrientation(LinearLayout.VERTICAL);
      tabView.setGravity(Gravity.CENTER_HORIZONTAL);
      tabView.setPadding(Theme.dp(c, 10), Theme.dp(c, 8), Theme.dp(c, 10), 0);
      LinearLayout labelRow = Theme.row(c);
      TextView label = Theme.bold(c, t[1], 13.5f, key.equals(tab) ? Theme.TEXT : Theme.TEXT2);
      labelRow.addView(label);
      if (!t[2].isEmpty()) {
        TextView n = Theme.medium(c, " " + t[2], 11f, Theme.TEXT2);
        labelRow.addView(n);
      }
      tabView.addView(labelRow, Theme.wrap());
      View indicator = new View(c);
      LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(-1, Theme.dp(c, 2));
      ilp.setMargins(0, Theme.dp(c, 8), 0, 0);
      indicator.setLayoutParams(ilp);
      indicator.setBackground(Theme.round(key.equals(tab) ? Theme.TEXT : 0x00000000, 99, c));
      tabView.addView(indicator);
      tabView.setOnClickListener(v -> showTab(key));
      tabRow.addView(tabView);
    }
    hs.setTag(tabRow);
    column.addView(hs, new LinearLayout.LayoutParams(-1, -2));
  }

  private void refreshTabIndicators() {
    if (tabRow == null) return;
    for (int i = 0; i < tabRow.getChildCount() && i < tabDefs.size(); i++) {
      LinearLayout tabView = (LinearLayout) tabRow.getChildAt(i);
      boolean on = tabDefs.get(i)[0].equals(tab);
      LinearLayout labelRow = (LinearLayout) tabView.getChildAt(0);
      ((TextView) labelRow.getChildAt(0)).setTextColor(on ? Theme.TEXT : Theme.TEXT2);
      tabView.getChildAt(1).setBackground(Theme.round(on ? Theme.TEXT : 0x00000000, 99, app.activity));
    }
  }

  private void showTab(String key) {
    tab = key;
    refreshTabIndicators();
    if (panel == null) return;
    panel.removeAllViews();
    switch (key) {
      case "episodes": renderEpisodes(); break;
      case "characters": renderCharacters(); break;
      case "related": renderRelated(); break;
      case "order": renderOrder(); break;
      default: renderOverview();
    }
  }

  private static JSONArray relationsAnime(JSONObject a) {
    JSONArray out = new JSONArray();
    JSONObject rel = a.optJSONObject("relations");
    JSONArray edges = rel == null ? null : rel.optJSONArray("edges");
    if (edges == null) return out;
    for (int i = 0; i < edges.length(); i++) {
      JSONObject e = edges.optJSONObject(i);
      JSONObject n = e == null ? null : e.optJSONObject("node");
      if (n != null && "ANIME".equals(n.optString("type"))) out.put(e);
    }
    return out;
  }

  private void renderOverview() {
    Context c = app.activity;
    JSONObject a = anime;
    String[][] rows = {
        {"Format", Media.pretty(a.optString("format", ""))},
        {"Episodes", a.optInt("episodes", 0) > 0 ? String.valueOf(a.optInt("episodes")) : ""},
        {"Duration", a.optInt("duration", 0) > 0 ? a.optInt("duration") + " min per episode" : ""},
        {"Status", Media.pretty(a.optString("status", ""))},
        {"Season", Media.seasonLabel(a.optString("season", ""), a.optInt("seasonYear", 0))},
        {"Start date", date(a.optJSONObject("startDate"))},
        {"End date", date(a.optJSONObject("endDate"))},
        {"Source", Media.pretty(a.optString("source", ""))},
        {"Studio", Media.studio(a)},
        {"Popularity", a.optInt("popularity", 0) > 0 ? String.format(java.util.Locale.US, "%,d", a.optInt("popularity")) + " members" : ""},
        {"Favourites", a.optInt("favourites", 0) > 0 ? String.format(java.util.Locale.US, "%,d", a.optInt("favourites")) : ""},
        {"Romaji", Media.romaji(a)},
    };
    for (String[] r : rows) {
      if (r[1] == null || r[1].isEmpty()) continue;
      LinearLayout row = Theme.row(c);
      row.setGravity(Gravity.TOP);
      row.setPadding(0, Theme.dp(c, 9), 0, Theme.dp(c, 9));
      TextView k = Theme.medium(c, r[0], 12.5f, Theme.TEXT2);
      k.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 104), -2));
      TextView v = Theme.medium(c, r[1], 12.5f, Theme.TEXT);
      v.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
      row.addView(k);
      row.addView(v);
      panel.addView(row);
      View line = new View(c);
      line.setBackgroundColor(Theme.LINE);
      panel.addView(line, new LinearLayout.LayoutParams(-1, 1));
    }
    JSONArray links = a.optJSONArray("externalLinks");
    if (links != null && links.length() > 0) {
      TextView head = Theme.bold(c, "Links", 15f, Theme.TEXT);
      head.setPadding(0, Theme.dp(c, 18), 0, Theme.dp(c, 8));
      panel.addView(head);
      FlowLayout flow = new FlowLayout(c);
      flow.setGaps(Theme.dp(c, 7), Theme.dp(c, 7));
      for (int i = 0; i < links.length(); i++) {
        JSONObject l = links.optJSONObject(i);
        if (l == null || l.optString("url", "").isEmpty()) continue;
        final String url = l.optString("url");
        LinearLayout chip = factChip(c, R.drawable.ic_k_external);
        chip.addView(Theme.bold(c, l.optString("site", "Link"), 12f, Theme.TEXT));
        chip.setOnClickListener(v -> app.openExternal(url));
        flow.addView(chip);
      }
      panel.addView(flow, new LinearLayout.LayoutParams(-1, -2));
    }
  }

  private static String date(JSONObject d) {
    if (d == null) return "";
    int y = d.optInt("year", 0);
    if (y <= 0) return "";
    int m = d.optInt("month", 0), day = d.optInt("day", 0);
    StringBuilder sb = new StringBuilder(String.valueOf(y));
    if (m > 0) sb.append(" ").append(Media.monthName(m));
    if (day > 0) sb.append(" ").append(day);
    return sb.toString();
  }

  /* ---------- episodes tab ---------- */

  private List<JSONObject> episodeList() {
    List<JSONObject> out = new ArrayList<>();
    try {
      JSONObject show = new JSONObject();
      for (String k : new String[]{"streamingEpisodes", "description", "episodes", "nextAiringEpisode", "format", "status"}) {
        if (anime.has(k) && !anime.isNull(k)) show.put(k, anime.opt(k));
      }
      JSONObject input = new JSONObject();
      input.put("show", show);
      input.put("schedule", schedule);
      input.put("source", partEpisodes == null ? new JSONArray() : partEpisodes);
      input.put("offset", partOffset);
      String raw = com.koma.app.KomaCore.episodeIndex(input.toString());
      JSONArray arr = raw == null ? null : new JSONArray(raw);
      if (arr != null) out.addAll(Media.objects(arr));
    } catch (Throwable ignored) {}
    return out;
  }

  private void renderEpisodes() {
    Context c = app.activity;
    List<JSONObject> eps = episodeList();
    if (eps.isEmpty() && partEpisodes == null) {
      // Wait for the streaming source's list rather than showing an empty grid too early.
      TextView loading = Theme.medium(c, "Loading episodes…", 13f, Theme.TEXT2);
      loading.setGravity(Gravity.CENTER);
      loading.setPadding(0, Theme.dp(c, 30), 0, Theme.dp(c, 30));
      panel.addView(loading, new LinearLayout.LayoutParams(-1, -2));
      inFlight = true;
      panel.postDelayed(() -> { inFlight = false; if (alive && "episodes".equals(tab) && panel != null) showTab("episodes"); }, 1800);
      return;
    }
    inFlight = false;
    if (eps.isEmpty()) {
      emptyState("No episodes yet", "AniList hasn't listed episodes for this title. Check back once it starts airing.", R.drawable.ic_k_tv);
      return;
    }
    java.util.Set<Integer> seen = new java.util.HashSet<>(app.store.watchedEps(animeId));
    int nextUp = -1;
    for (JSONObject e : eps) {
      if (!e.optBoolean("later", false) && !seen.contains(e.optInt("n"))) { nextUp = e.optInt("n"); break; }
    }
    int pages = (int) Math.ceil(eps.size() / (double) PAGE);
    if (episodePage < 0) episodePage = nextUp > 0 ? (nextUp - 1) / PAGE : 0;
    episodePage = Math.max(0, Math.min(pages - 1, episodePage));
    final int pageNow = episodePage;

    LinearLayout tools = Theme.row(c);
    TextView summary = Theme.medium(c, eps.size() + " episodes · " + seen.size() + " watched", 12f, Theme.TEXT2);
    tools.addView(summary, new LinearLayout.LayoutParams(0, -2, 1f));
    if (pages > 1) {
      int from = pageNow * PAGE + 1, to = Math.min(eps.size(), (pageNow + 1) * PAGE);
      LinearLayout range = Theme.row(c);
      range.setBackground(Theme.roundStroke(Theme.BG1, 9, Theme.LINE, 1, c));
      range.setPadding(Theme.dp(c, 10), Theme.dp(c, 5), Theme.dp(c, 8), Theme.dp(c, 5));
      range.addView(Theme.bold(c, from + "-" + to, 12f, Theme.TEXT));
      range.addView(Theme.iconNoLp(c, R.drawable.ic_k_down, 12, Theme.TEXT2));
      range.setOnClickListener(v -> {
        List<String> opts = new ArrayList<>();
        for (int i = 0; i < pages; i++) opts.add((i * PAGE + 1) + "-" + Math.min(eps.size(), (i + 1) * PAGE));
        app.choose("Episodes", opts, pageNow, i -> { episodePage = i; showTab("episodes"); });
      });
      tools.addView(range);
    }
    panel.addView(tools, new LinearLayout.LayoutParams(-1, -2));

    LinearLayout grid = new LinearLayout(c);
    grid.setOrientation(LinearLayout.VERTICAL);
    LinearLayout.LayoutParams glp = new LinearLayout.LayoutParams(-1, -2);
    glp.setMargins(0, Theme.dp(c, 10), 0, 0);
    int w = cardWidthDp;
    int col = 0;
    LinearLayout row = null;
    for (int i = pageNow * PAGE; i < Math.min(eps.size(), (pageNow + 1) * PAGE); i++) {
      JSONObject e = eps.get(i);
      if (col == 0) {
        row = Theme.row(c);
        row.setGravity(Gravity.TOP);
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(-1, -2);
        rlp.setMargins(0, 0, 0, Theme.dp(c, 14));
        grid.addView(row, rlp);
      }
      View card = episodeCard(c, e, w, seen.contains(e.optInt("n")), e.optInt("n") == nextUp);
      LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(Theme.dp(c, w), -2);
      if (col == 0) clp.setMargins(0, 0, Theme.dp(c, 12), 0); else clp.setMargins(0, 0, 0, 0);
      row.addView(card, clp);
      col = (col + 1) % 2;
    }
    panel.addView(grid, glp);
  }

  private View episodeCard(Context c, JSONObject e, int widthDp, boolean seen, boolean nextUp) {
    int n = e.optInt("n", 1);
    boolean later = e.optBoolean("later", false);
    LinearLayout card = new LinearLayout(c);
    card.setOrientation(LinearLayout.VERTICAL);
    FrameLayout thumb = new FrameLayout(c);
    Theme.roundClip(thumb, 10, c);
    thumb.setBackground(Theme.round(Theme.BG1, 10, c));
    int h = Math.round(Theme.dpf(c, widthDp) * 0.66f);
    thumb.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, widthDp), h));
    String still = e.optString("thumb", "");
    if (!still.isEmpty() && !"null".equals(still)) {
      ImageView img = new ImageView(c);
      img.setScaleType(ImageView.ScaleType.CENTER_CROP);
      Img.load(img, app.abs(still), Theme.dp(c, widthDp));
      if (later) img.setAlpha(0.5f);
      thumb.addView(img, new FrameLayout.LayoutParams(-1, -1));
    } else {
      TextView big = Theme.bold(c, String.valueOf(n), 30f, later ? 0x55F8F8F8 : Theme.TEXT2);
      thumb.addView(big, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
    }
    TextView tag = Theme.bold(c, "EP " + n, 10f, Theme.TEXT);
    tag.setBackground(Theme.round(0xCC000000, 999, c));
    tag.setPadding(Theme.dp(c, 6), Theme.dp(c, 3), Theme.dp(c, 6), Theme.dp(c, 3));
    FrameLayout.LayoutParams tagLp = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.LEFT);
    tagLp.setMargins(Theme.dp(c, 6), 0, 0, Theme.dp(c, 6));
    thumb.addView(tag, tagLp);
    if (seen) {
      Theme.FrameIcon check = new Theme.FrameIcon(c);
      check.setBackground(Theme.circle(0xCC000000, c));
      check.addView(Theme.iconNoLp(c, R.drawable.ic_k_check, 11, Theme.TEXT), new FrameLayout.LayoutParams(Theme.dp(c, 11), Theme.dp(c, 11), Gravity.CENTER));
      FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(Theme.dp(c, 24), Theme.dp(c, 24), Gravity.TOP | Gravity.RIGHT);
      clp.setMargins(0, Theme.dp(c, 6), Theme.dp(c, 6), 0);
      thumb.addView(check, clp);
    }
    card.addView(thumb);
    TextView t = Theme.bold(c, Media.str(e, "title", "Episode " + n).isEmpty() ? "Episode " + n : Media.str(e, "title", "Episode " + n), 12.5f, later ? Theme.TEXT2 : Theme.TEXT);
    Theme.maxLines(t, 2);
    t.setPadding(0, Theme.dp(c, 7), 0, 0);
    card.addView(t);
    String sub;
    long at = e.optLong("at", 0);
    if (nextUp) sub = "Up next · " + (at > 0 && at * 1000L > System.currentTimeMillis() ? Media.when(at) : "Available");
    else if (at > 0 && at * 1000L > System.currentTimeMillis()) sub = Media.when(at);
    else if (later) sub = "Not aired yet";
    else sub = "Available";
    TextView st = Theme.medium(c, sub, 11f, nextUp ? Theme.TEXT : Theme.TEXT2);
    st.setPadding(0, Theme.dp(c, 3), 0, 0);
    card.addView(st);
    if (!later) card.setOnClickListener(v -> app.openWatch(animeId, n, 0));
    else card.setAlpha(0.62f);
    return card;
  }

  /* ---------- characters ---------- */

  private void renderCharacters() {
    Context c = app.activity;
    JSONObject ch = anime.optJSONObject("characters");
    JSONArray edges = ch == null ? null : ch.optJSONArray("edges");
    if (edges == null || edges.length() == 0) { emptyState("No cast listed", "AniList has no character list for this title.", R.drawable.ic_k_users); return; }
    for (int i = 0; i < edges.length(); i++) {
      JSONObject e = edges.optJSONObject(i);
      if (e == null) continue;
      JSONObject node = e.optJSONObject("node");
      if (node == null) continue;
      JSONArray vas = e.optJSONArray("voiceActors");
      JSONObject va = vas != null && vas.length() > 0 ? vas.optJSONObject(0) : null;
      LinearLayout row = Theme.row(c);
      row.setPadding(0, Theme.dp(c, 8), 0, Theme.dp(c, 8));
      ImageView pic = new ImageView(c);
      pic.setScaleType(ImageView.ScaleType.CENTER_CROP);
      String imgUrl = node.optJSONObject("image") == null ? "" : node.optJSONObject("image").optString("medium", "");
      Img.load(pic, app.abs(imgUrl), Theme.dp(c, 50));
      pic.setBackground(Theme.round(Theme.BG1, 8, c));
      Theme.roundClip(pic, 8, c);
      row.addView(pic, new LinearLayout.LayoutParams(Theme.dp(c, 50), Theme.dp(c, 70)));
      LinearLayout names = new LinearLayout(c);
      names.setOrientation(LinearLayout.VERTICAL);
      names.setPadding(Theme.dp(c, 10), 0, Theme.dp(c, 6), 0);
      JSONObject nm = node.optJSONObject("name");
      names.addView(Theme.bold(c, nm == null ? "" : nm.optString("full", ""), 12.5f, Theme.TEXT));
      names.addView(Theme.medium(c, Media.pretty(e.optString("role", "")), 11.5f, Theme.TEXT2));
      row.addView(names, new LinearLayout.LayoutParams(0, -2, 1f));
      if (va != null) {
        LinearLayout vaBox = new LinearLayout(c);
        vaBox.setOrientation(LinearLayout.VERTICAL);
        vaBox.setGravity(Gravity.RIGHT);
        JSONObject vn = va.optJSONObject("name");
        TextView vname = Theme.bold(c, vn == null ? "" : vn.optString("full", ""), 12.5f, Theme.TEXT);
        vname.setGravity(Gravity.RIGHT);
        vaBox.addView(vname);
        TextView vlang = Theme.medium(c, "Japanese", 11.5f, Theme.TEXT2);
        vlang.setGravity(Gravity.RIGHT);
        vaBox.addView(vlang);
        row.addView(vaBox, new LinearLayout.LayoutParams(0, -2, 0.8f));
        JSONObject vimg = va.optJSONObject("image");
        ImageView vpic = new ImageView(c);
        vpic.setScaleType(ImageView.ScaleType.CENTER_CROP);
        Img.load(vpic, app.abs(vimg == null ? "" : vimg.optString("medium", "")), Theme.dp(c, 50));
        vpic.setBackground(Theme.round(Theme.BG1, 8, c));
        Theme.roundClip(vpic, 8, c);
        row.addView(vpic, new LinearLayout.LayoutParams(Theme.dp(c, 50), Theme.dp(c, 70)));
      }
      panel.addView(row);
      View line = new View(c);
      line.setBackgroundColor(Theme.LINE);
      panel.addView(line, new LinearLayout.LayoutParams(-1, 1));
    }
  }

  /* ---------- related ---------- */

  private void renderRelated() {
    Context c = app.activity;
    JSONArray rel = relationsAnime(anime);
    int w = cardWidthDp;
    if (rel.length() > 0) {
      TextView head = Theme.bold(c, "Related", 15f, Theme.TEXT);
      head.setPadding(0, Theme.dp(c, 2), 0, Theme.dp(c, 10));
      panel.addView(head);
      LinearLayout grid = Theme.column(c);
      LinearLayout row = null;
      int col = 0;
      for (int i = 0; i < rel.length(); i++) {
        JSONObject edge = rel.optJSONObject(i);
        if (edge == null) continue;
        JSONObject n = edge.optJSONObject("node");
        if (n == null) continue;
        if (col == 0) {
          row = Theme.row(c);
          row.setGravity(Gravity.TOP);
          LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(-1, -2);
          rlp.setMargins(0, 0, 0, Theme.dp(c, 20));
          grid.addView(row, rlp);
        }
        View card = relationCard(c, n, w, Media.pretty(edge.optString("relationType", "")));
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(Theme.dp(c, w), -2);
        if (col == 0) clp.setMargins(0, 0, Theme.dp(c, 12), 0);
        row.addView(card, clp);
        col = (col + 1) % 2;
      }
      panel.addView(grid, new LinearLayout.LayoutParams(-1, -2));
    }
    JSONObject rc = anime.optJSONObject("recommendations");
    JSONArray nodes = rc == null ? null : rc.optJSONArray("nodes");
    List<JSONObject> recs = new ArrayList<>();
    if (nodes != null) {
      for (int i = 0; i < nodes.length(); i++) {
        JSONObject n = nodes.optJSONObject(i);
        JSONObject m = n == null ? null : n.optJSONObject("mediaRecommendation");
        if (m != null) recs.add(m);
      }
    }
    if (!recs.isEmpty()) {
      TextView head = Theme.bold(c, "You might also like", 15f, Theme.TEXT);
      head.setPadding(0, Theme.dp(c, 20), 0, Theme.dp(c, 10));
      panel.addView(head);
      LinearLayout grid = Theme.column(c);
      LinearLayout row = null;
      int col = 0;
      for (JSONObject m : recs) {
        if (col == 0) {
          row = Theme.row(c);
          row.setGravity(Gravity.TOP);
          LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(-1, -2);
          rlp.setMargins(0, 0, 0, Theme.dp(c, 20));
          grid.addView(row, rlp);
        }
        Cards.AnimeCard card = new Cards.AnimeCard(app, w);
        card.bind(m, null);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(Theme.dp(c, w), -2);
        if (col == 0) clp.setMargins(0, 0, Theme.dp(c, 12), 0);
        row.addView(card, clp);
        col = (col + 1) % 2;
      }
      panel.addView(grid, new LinearLayout.LayoutParams(-1, -2));
    }
    if (rel.length() == 0 && recs.isEmpty()) {
      emptyState("Nothing related", "AniList lists no related titles or recommendations.", R.drawable.ic_k_grid);
    }
  }

  private View relationCard(Context c, JSONObject n, int w, String relType) {
    LinearLayout card = new LinearLayout(c);
    card.setOrientation(LinearLayout.VERTICAL);
    FrameLayout poster = new FrameLayout(c);
    poster.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, w), Math.round(Theme.dpf(c, w) * 1.5f)));
    Theme.roundClip(poster, 12, c);
    poster.setBackground(Theme.round(Theme.BG1, 12, c));
    ImageView img = new ImageView(c);
    img.setScaleType(ImageView.ScaleType.CENTER_CROP);
    String url = Media.poster(n);
    if (url.isEmpty()) url = Media.big(n);
    Img.load(img, app.abs(url), Theme.dp(c, w));
    poster.addView(img, new FrameLayout.LayoutParams(-1, -1));
    String fmt = Media.pretty(n.optString("format", ""));
    if (!fmt.isEmpty()) {
      TextView badge = Theme.bold(c, fmt, 10.5f, Theme.TEXT);
      badge.setBackground(Theme.round(0x99000000, 999, c));
      badge.setPadding(Theme.dp(c, 7), Theme.dp(c, 3), Theme.dp(c, 7), Theme.dp(c, 3));
      FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.RIGHT);
      blp.setMargins(0, Theme.dp(c, 7), Theme.dp(c, 7), 0);
      poster.addView(badge, blp);
    }
    card.addView(poster);
    TextView t = Theme.bold(c, Media.name(n), 12.5f, Theme.TEXT);
    Theme.maxLines(t, 2);
    t.setPadding(0, Theme.dp(c, 8), 0, 0);
    card.addView(t, new LinearLayout.LayoutParams(Theme.dp(c, w), -2));
    TextView meta = Theme.medium(c, relType, 11f, Theme.TEXT2);
    Theme.single(meta);
    meta.setPadding(0, Theme.dp(c, 3), 0, 0);
    card.addView(meta, new LinearLayout.LayoutParams(Theme.dp(c, w), -2));
    card.setOnClickListener(v -> app.openAnime(n.optInt("id"), null));
    return card;
  }

  /* ---------- watch order ---------- */

  private void renderOrder() {
    Context c = app.activity;
    TextView loading = Theme.medium(c, "Building the watch order.", 13f, Theme.TEXT2);
    loading.setPadding(0, Theme.dp(c, 20), 0, Theme.dp(c, 20));
    panel.addView(loading);
    final List<JSONObject> before = new ArrayList<>();
    walkBack(anime, before, 0, () -> {
      if (!alive) return;
      List<JSONObject> result = new ArrayList<>();
      for (int i = before.size() - 1; i >= 0; i--) result.add(before.get(i));
      result.add(anime);
      stepForward(anime, result, () -> { if (alive) paintOrder(result); });
    });
  }

  private void walkBack(JSONObject current, List<JSONObject> acc, int depth, Runnable done) {
    if (depth >= 8) { done.run(); return; }
    JSONArray edges = current.optJSONObject("relations") == null ? null : current.optJSONObject("relations").optJSONArray("edges");
    JSONObject next = null;
    if (edges != null) {
      for (int i = 0; i < edges.length(); i++) {
        JSONObject e = edges.optJSONObject(i);
        if (e == null || !"PREQUEL".equals(e.optString("relationType"))) continue;
        JSONObject n = e.optJSONObject("node");
        if (n == null || !"ANIME".equals(n.optString("type"))) continue;
        next = n;
        if (!"NOT_YET_RELEASED".equals(n.optString("status"))) break;
      }
    }
    if (next == null) { done.run(); return; }
    final int id = next.optInt("id");
    if (id == animeId) { done.run(); return; }
    app.api.get("/api/anime/" + id, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          acc.add((JSONObject) value);
          walkBack((JSONObject) value, acc, depth + 1, done);
        } else done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
  }

  private void paintOrder(List<JSONObject> result) {
    Context c = app.activity;
    panel.removeAllViews();
    if (result.size() < 2) {
      emptyState("Nothing to order", "There's no sequel, prequel or side story here - this title stands on its own.", R.drawable.ic_k_list);
      return;
    }
    for (int i = 0; i < result.size(); i++) {
      JSONObject m = result.get(i);
      boolean here = m.optInt("id") == animeId;
      LinearLayout row = Theme.row(c);
      if (here) row.setBackground(Theme.roundStroke(Theme.BG1, 12, Theme.TEXT, 1, c));
      row.setPadding(Theme.dp(c, 12), Theme.dp(c, 11), Theme.dp(c, 12), Theme.dp(c, 11));
      row.setLayoutParams(new LinearLayout.LayoutParams(-1, -2));
      TextView num = Theme.bold(c, String.valueOf(i + 1), 14f, here ? Theme.TEXT : Theme.TEXT2);
      num.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 30), -2));
      row.addView(num);
      LinearLayout col = new LinearLayout(c);
      col.setOrientation(LinearLayout.VERTICAL);
      col.addView(Theme.bold(c, Media.name(m), 13.5f, Theme.TEXT));
      String meta = Media.pretty(m.optString("format", ""));
      if (m.optInt("episodes", 0) > 0) meta += (meta.isEmpty() ? "" : " · ") + m.optInt("episodes") + " eps";
      if ("RELEASING".equals(m.optString("status"))) meta += (meta.isEmpty() ? "" : " · ") + "Airing";
      else if ("NOT_YET_RELEASED".equals(m.optString("status"))) meta += (meta.isEmpty() ? "" : " · ") + "Upcoming";
      TextView sm = Theme.medium(c, meta, 11.5f, Theme.TEXT2);
      sm.setPadding(0, Theme.dp(c, 3), 0, 0);
      col.addView(sm);
      row.addView(col, new LinearLayout.LayoutParams(0, -2, 1f));
      if (here) row.addView(Theme.iconNoLp(c, R.drawable.ic_k_play, 15, Theme.TEXT));
      else {
        final int id = m.optInt("id");
        row.setOnClickListener(v -> app.openAnime(id, "overview"));
      }
      panel.addView(row);
      View line = new View(c);
      line.setBackgroundColor(Theme.LINE);
      panel.addView(line, new LinearLayout.LayoutParams(-1, 1));
    }
  }

  private void stepForward(JSONObject current, List<JSONObject> result, Runnable done) {
    JSONArray edges = current.optJSONObject("relations") == null ? null : current.optJSONObject("relations").optJSONArray("edges");
    JSONObject next = null;
    if (edges != null) {
      for (int i = 0; i < edges.length(); i++) {
        JSONObject e = edges.optJSONObject(i);
        if (e == null || !"SEQUEL".equals(e.optString("relationType"))) continue;
        JSONObject n = e.optJSONObject("node");
        if (n == null || !"ANIME".equals(n.optString("type"))) continue;
        next = n;
        if (!"NOT_YET_RELEASED".equals(n.optString("status"))) break;
      }
    }
    if (next == null || result.size() >= 10) { done.run(); return; }
    final int id = next.optInt("id");
    if (id == animeId) { done.run(); return; }
    for (JSONObject seen : result) if (seen.optInt("id") == id) { done.run(); return; }
    app.api.get("/api/anime/" + id, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          result.add((JSONObject) value);
          stepForward((JSONObject) value, result, done);
        } else done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
  }

  private Context c() { return app.activity; }

  private void emptyState(String title, String body, int iconRes) {
    Context c = app.activity;
    LinearLayout box = new LinearLayout(c);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setGravity(Gravity.CENTER);
    box.setPadding(0, Theme.dp(c, 26), 0, Theme.dp(c, 26));
    Theme.FrameIcon bubble = new Theme.FrameIcon(c);
    bubble.setBackground(Theme.roundStroke(Theme.BG1, 16, Theme.LINE, 1, c));
    bubble.addView(Theme.iconNoLp(c, iconRes, 20, Theme.TEXT2), new FrameLayout.LayoutParams(Theme.dp(c, 20), Theme.dp(c, 20), Gravity.CENTER));
    LinearLayout wrap = new LinearLayout(c);
    wrap.setGravity(Gravity.CENTER);
    wrap.addView(bubble, new LinearLayout.LayoutParams(Theme.dp(c, 54), Theme.dp(c, 54)));
    box.addView(wrap);
    TextView t = Theme.bold(c, title, 16f, Theme.TEXT);
    t.setGravity(Gravity.CENTER);
    t.setPadding(0, Theme.dp(c, 12), 0, 0);
    box.addView(t);
    TextView p = Theme.medium(c, body, 13f, Theme.TEXT2);
    p.setGravity(Gravity.CENTER);
    p.setPadding(Theme.dp(c, 16), Theme.dp(c, 6), Theme.dp(c, 16), 0);
    box.addView(p);
    panel.addView(box, new LinearLayout.LayoutParams(-1, -2));
  }
}
