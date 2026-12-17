package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/** Settings: the same categories and controls as the web sheet, in native form. */
public final class SettingsScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private ScrollView scroll;
  private LinearLayout column;
  private LinearLayout tabsRow;
  private LinearLayout pane;
  private String tab = "playback";
  private final String[] tabKeys = {"playback", "subtitles", "appearance", "account", "system"};
  private final String[] tabLabels = {"Playback", "Subtitles", "Appearance", "Account", "System"};

  public SettingsScreen(PhoneApp app) { this.app = app; }

  @Override public View build() {
    Context c = app.activity;
    LinearLayout root = new LinearLayout(c);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackgroundColor(Theme.BG);

    LinearLayout head = new LinearLayout(c);
    head.setOrientation(LinearLayout.VERTICAL);
    head.setPadding(Theme.dp(c, 16), Theme.dp(c, 20), Theme.dp(c, 16), 0);
    head.addView(Theme.bold(c, "Settings", 25f, Theme.TEXT));
    android.widget.HorizontalScrollView hs = new android.widget.HorizontalScrollView(c);
    hs.setHorizontalScrollBarEnabled(false);
    hs.setClipToPadding(false);
    hs.setPadding(0, Theme.dp(c, 12), 0, 0);
    tabsRow = Theme.row(c);
    hs.addView(tabsRow, new android.widget.HorizontalScrollView.LayoutParams(-2, -2));
    head.addView(hs, new LinearLayout.LayoutParams(-1, -2));
    root.addView(head, new LinearLayout.LayoutParams(-1, -2));

    scroll = app.pageScroll();
    column = new LinearLayout(c);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(Theme.dp(c, 16), Theme.dp(c, 12), Theme.dp(c, 16), Theme.dp(c, 40) + app.bottomInset);
    scroll.addView(column, new LinearLayout.LayoutParams(-1, -2));
    root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1f));

    paintTabs();
    paintPane();
    return root;
  }

  private void paintTabs() {
    Context c = app.activity;
    tabsRow.removeAllViews();
    for (int i = 0; i < tabKeys.length; i++) {
      final String key = tabKeys[i];
      boolean on = key.equals(tab);
      LinearLayout t = Theme.row(c);
      t.setBackground(on ? Theme.round(Theme.TEXT, 999, c) : Theme.roundStroke(Theme.BG1, 999, Theme.LINE, 1, c));
      t.setPadding(Theme.dp(c, 13), Theme.dp(c, 7), Theme.dp(c, 13), Theme.dp(c, 7));
      LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
      lp.setMargins(0, 0, Theme.dp(c, 6), Theme.dp(c, 4));
      t.setLayoutParams(lp);
      t.addView(Theme.bold(c, tabLabels[i], 12.5f, on ? Theme.PRIMARY_FG : Theme.TEXT2));
      t.setOnClickListener(v -> { tab = key; paintTabs(); paintPane(); scroll.scrollTo(0, 0); });
      tabsRow.addView(t);
    }
  }

  private void paintPane() {
    column.removeAllViews();
    switch (tab) {
      case "subtitles": paintSubtitles(); break;
      case "appearance": paintAppearance(); break;
      case "account": paintAccount(); break;
      case "system": paintSystem(); break;
      default: paintPlayback();
    }
  }

  private void groupTitle(String title) {
    TextView t = Theme.bold(app.activity, title, 16f, Theme.TEXT);
    t.setPadding(0, Theme.dp(app.activity, 12), 0, Theme.dp(app.activity, 4));
    column.addView(t);
  }

  private void note(String text) {
    TextView t = Theme.medium(app.activity, text, 12f, Theme.TEXT2);
    t.setLineSpacing(Theme.dpf(app.activity, 3), 1f);
    t.setPadding(0, Theme.dp(app.activity, 2), 0, Theme.dp(app.activity, 10));
    column.addView(t, new LinearLayout.LayoutParams(-1, -2));
  }

  private LinearLayout segmented(String[] labels, int selected, java.util.function.IntConsumer onPick) {
    Context c = app.activity;
    LinearLayout seg = Theme.row(c);
    seg.setBackground(Theme.roundStroke(Theme.BG1, 12, Theme.LINE, 1, c));
    seg.setPadding(Theme.dp(c, 4), Theme.dp(c, 4), Theme.dp(c, 4), Theme.dp(c, 4));
    for (int i = 0; i < labels.length; i++) {
      final int index = i;
      boolean on = i == selected;
      TextView t = Theme.bold(c, labels[i], 12.5f, on ? Theme.PRIMARY_FG : Theme.TEXT2);
      t.setGravity(Gravity.CENTER);
      t.setPadding(Theme.dp(c, 8), Theme.dp(c, 9), Theme.dp(c, 8), Theme.dp(c, 9));
      t.setBackground(on ? Theme.round(Theme.TEXT, 9, c) : null);
      t.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
      t.setOnClickListener(v -> { onPick.accept(index); paintPane(); });
      seg.addView(t);
    }
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
    lp.setMargins(0, Theme.dp(c, 4), 0, Theme.dp(c, 8));
    seg.setLayoutParams(lp);
    return seg;
  }

  private void switchRow(String label, boolean checked, java.util.function.Consumer<Boolean> onChange) {
    Context c = app.activity;
    LinearLayout row = Theme.row(c);
    row.setPadding(0, Theme.dp(c, 12), 0, Theme.dp(c, 12));
    TextView t = Theme.medium(c, label, 13.5f, Theme.TEXT);
    row.addView(t, new LinearLayout.LayoutParams(0, -2, 1f));
    final boolean[] state = {checked};
    FrameLayout track = new FrameLayout(c);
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
    track.addView(thumb[0], new FrameLayout.LayoutParams(Theme.dp(c, 15), Theme.dp(c, 15)));
    track.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 42), Theme.dp(c, 24)));
    paint.run();
    track.setOnClickListener(v -> {
      state[0] = !state[0];
      paint.run();
      onChange.accept(state[0]);
    });
    row.addView(track);
    column.addView(row, new LinearLayout.LayoutParams(-1, -2));
    divider();
  }

  private void divider() {
    View line = new View(app.activity);
    line.setBackgroundColor(Theme.LINE);
    column.addView(line, new LinearLayout.LayoutParams(-1, 1));
  }

  private void choiceRow(String label, String value, Runnable onClick) {
    Context c = app.activity;
    LinearLayout row = Theme.row(c);
    row.setPadding(0, Theme.dp(c, 13), 0, Theme.dp(c, 13));
    row.addView(Theme.medium(c, label, 13.5f, Theme.TEXT), new LinearLayout.LayoutParams(0, -2, 1f));
    TextView v = Theme.bold(c, value, 12.5f, Theme.TEXT2);
    v.setPadding(Theme.dp(c, 8), 0, Theme.dp(c, 6), 0);
    row.addView(v);
    row.addView(Theme.iconNoLp(c, R.drawable.ic_k_right, 13, Theme.TEXT2));
    row.setOnClickListener(view -> onClick.run());
    column.addView(row, new LinearLayout.LayoutParams(-1, -2));
    divider();
  }

  /* ---------- playback ---------- */

  private void paintPlayback() {
    groupTitle("Preferred audio");
    note("Choose Japanese audio with subtitles or English dubbed audio. If the English dub is unavailable for an episode, Koma falls back to subtitles for that episode.");
    column.addView(segmented(new String[]{"Subtitles", "English dub"}, "dub".equals(app.store.audioPref()) ? 1 : 0, i -> {
      app.store.setAudioPref(i == 1 ? "dub" : "sub");
      app.toast(i == 1 ? "Preferred audio: English dub" : "Preferred audio: Subtitles");
    }));

    groupTitle("Playback");
    switchRow("Autoplay the next episode", app.store.autoNext(), v -> app.store.setAutoNext(v));
    switchRow("Skip the opening", app.store.autoSkipIntro(), v -> app.store.setAutoSkipIntro(v));
    switchRow("Skip the ending", app.store.getString("autoSkipOutro", "0").equals("1"), v -> app.store.setBool("autoSkipOutro", v));
    switchRow("Autoplay when you open an episode", app.store.getBool("autoStart", true), v -> app.store.setBool("autoStart", v));
    note("Playback in the native player uses the device's own volume keys and hardware video decoder.");
  }

  /* ---------- subtitles ---------- */

  private void paintSubtitles() {
    groupTitle("Subtitles");
    note("Koma opens every anime with English subtitles - Automatic always means English. Pick another language and Koma uses it whenever the source has it.");
    final String[] codes = {"", "en", "ja", "es", "pt", "fr", "de", "it", "ru", "ar", "hi", "zh", "tr", "pl", "id", "th"};
    final String[] names = {"Automatic", "English", "Japanese", "Spanish", "Portuguese", "French", "German", "Italian", "Russian", "Arabic", "Hindi", "Chinese", "Turkish", "Polish", "Indonesian", "Thai"};
    String cur = app.store.subLang();
    int found = 0;
    for (int i = 0; i < codes.length; i++) if (codes[i].equals(cur)) found = i;
    final int current = found;
    choiceRow("Preferred subtitle language", names[current], () -> {
      List<String> opts = new ArrayList<>();
      for (String n : names) opts.add(n);
      app.choose("Preferred subtitle language", opts, current, i -> app.store.setSubLang(codes[i]));
    });

    groupTitle("Subtitle appearance");
    note("Start with a preset, then adjust any control below.");
    int size = app.store.ccSize();
    column.addView(segmented(new String[]{"Default", "Large", "High contrast"}, size == 2 ? 2 : size == 1 ? 0 : 0, i -> {
      if (i == 0) { app.store.setCcSize(1); app.store.setCcColor(0xFFFFFFFF); app.store.setCcBackground(true); }
      else if (i == 1) { app.store.setCcSize(2); app.store.setCcColor(0xFFFFFFFF); app.store.setCcBackground(true); }
      else { app.store.setCcSize(1); app.store.setCcColor(0xFFFFFF00); app.store.setCcBackground(true); }
    }));

    final String[] sizeNames = {"Small", "Medium", "Large", "Extra large"};
    choiceRow("Text size", sizeNames[Math.max(0, Math.min(3, app.store.ccSize()))], () -> {
      List<String> opts = new ArrayList<>();
      for (String n : sizeNames) opts.add(n);
      app.choose("Text size", opts, Math.max(0, Math.min(3, app.store.ccSize())), i -> app.store.setCcSize(i));
    });
    final String[] colorNames = {"White", "Yellow", "Cyan", "Green", "Black"};
    final int[] colors = {0xFFFFFFFF, 0xFFFFFF00, 0xFF00FFFF, 0xFF00FF00, 0xFF000000};
    int colorIdx = 0;
    for (int i = 0; i < colors.length; i++) if (colors[i] == app.store.ccColor()) colorIdx = i;
    final int ci = colorIdx;
    choiceRow("Text color", colorNames[ci], () -> {
      List<String> opts = new ArrayList<>();
      for (String n : colorNames) opts.add(n);
      app.choose("Text color", opts, ci, i -> app.store.setCcColor(colors[i]));
    });
    choiceRow("Background", app.store.ccBackground() ? "Solid black" : "None", () ->
        app.choose("Background", java.util.Arrays.asList("Solid black", "None"), app.store.ccBackground() ? 0 : 1,
            i -> app.store.setCcBackground(i == 0)));
    choiceRow("Position", app.store.ccTop() ? "Top" : "Raised above controls", () ->
        app.choose("Position", java.util.Arrays.asList("Raised above controls", "Top"), app.store.ccTop() ? 1 : 0,
            i -> app.store.setCcTop(i == 1)));

    TextView previewTitle = Theme.bold(app.activity, "Preview", 11f, Theme.TEXT2);
    previewTitle.setPadding(0, Theme.dp(app.activity, 14), 0, Theme.dp(app.activity, 6));
    column.addView(previewTitle);
    TextView preview = Theme.bold(app.activity, "Subtitles", 15f + Math.max(0, app.store.ccSize() - 1) * 3f, app.store.ccColor());
    preview.setGravity(Gravity.CENTER);
    preview.setBackground(Theme.roundStroke(app.store.ccBackground() ? 0xFF000000 : Theme.BG1, 10, Theme.LINE, 1, app.activity));
    preview.setPadding(0, Theme.dp(app.activity, 20), 0, Theme.dp(app.activity, 20));
    column.addView(preview, new LinearLayout.LayoutParams(-1, -2));
  }

  /* ---------- appearance ---------- */

  private void paintAppearance() {
    groupTitle("Appearance");
    column.addView(segmented(new String[]{"Light", "Dark"}, 1, i -> {
      app.store.setTheme(i == 0 ? "light" : "dark");
      app.toast("The native phone UI uses Koma's dark Sage theme.");
    }));
    note("The native phone UI keeps Koma's dark design. The web interface follows the Light/Dark setting.");
    switchRow("Interface motion", app.store.getBool("motion", false), v -> app.store.setBool("motion", v));
    note("The native UI already uses lightweight native transitions and lists instead of heavy effects.");
    switchRow("Data saver (load smaller artwork)", app.store.dataSaver(), v -> app.store.setDataSaver(v));
  }

  /* ---------- account ---------- */

  private void paintAccount() {
    groupTitle("List & progress sync");
    note("Connect AniList or MyAnimeList to synchronize your anime list and watch progress. Account sign-in and provider sync open in Koma's built-in web account screen; your native library and watch progress stay on this device.");
    LinearLayout actions = Theme.row(app.activity);
    actions.setPadding(0, Theme.dp(app.activity, 6), 0, Theme.dp(app.activity, 10));
    actions.addView(Theme.button(app.activity, "Connect account", R.drawable.ic_k_external, false, true, 0,
        v -> app.openWebAccount()));
    column.addView(actions);

    groupTitle("OpenSubtitles");
    note("Subtitle search and download runs in the web interface. Open it from the System tab's web interface button.");
  }

  /* ---------- system ---------- */

  private void paintSystem() {
    groupTitle("App");
    choiceRow("Open the full web interface", "Web view", () -> app.openWeb("/"));
    note("The web interface has account setup, OpenSubtitles, watch together, manga and backup tools that remain available alongside the native screens.");

    groupTitle("Data");
    choiceRow("Clear my progress and list", "Open", () -> app.confirm("Clear progress and list?",
        "This removes the shows in My list, watched episodes, watch progress and your watch journal from this device. It cannot be undone.",
        "Clear", () -> {
          app.store.clearLocalData();
          app.toast("Cleared progress and list.");
        }));
    choiceRow("About", "Koma " + appVersion(), () -> app.toast("Koma native phone UI"));
  }

  private String appVersion() {
    try { return app.activity.getPackageManager().getPackageInfo(app.activity.getPackageName(), 0).versionName; }
    catch (Exception e) { return ""; }
  }

  @Override public void onLeave() {}

  @Override public void onInsets() {
    if (column != null) column.setPadding(Theme.dp(app.activity, 16), Theme.dp(app.activity, 12),
        Theme.dp(app.activity, 16), Theme.dp(app.activity, 40) + app.bottomInset);
  }
}
