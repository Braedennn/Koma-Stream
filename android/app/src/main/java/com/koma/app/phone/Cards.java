package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONObject;

/** Reusable poster cards and rails shared by the native phone screens. */
public final class Cards {
  private Cards() {}

  public static class AnimeCard extends LinearLayout {
    public final PhoneApp app;
    public final int widthDp;
    private final FrameLayout poster;
    private final ImageView cover;
    private final TextView score, fmt, soon, title, meta;
    private final LinearLayout audioRow, audioChip1, audioChip2;
    private final TextView subCount, dubCount;
    private final Theme.FrameIcon quick;
    private final View progressBar, progressFill;
    private JSONObject data;
    private int targetWidthPx;

    public AnimeCard(PhoneApp app, int widthDp) {
      super(app.activity);
      this.app = app;
      this.widthDp = widthDp;
      setOrientation(VERTICAL);
      setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
      Context c = app.activity;
      targetWidthPx = Theme.dp(c, widthDp);

      poster = new FrameLayout(c);
      Theme.roundClip(poster, 12, c);
      poster.setBackground(Theme.round(Theme.BG1, 12, c));
      poster.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, widthDp), Math.round(Theme.dpf(c, widthDp) * 1.5f)));
      cover = new ImageView(c);
      cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
      poster.addView(cover, new FrameLayout.LayoutParams(-1, -1));

      score = Theme.bold(c, "", 10.5f, Theme.TEXT);
      score.setBackground(Theme.round(0x99000000, 999, c));
      score.setPadding(Theme.dp(c, 6), Theme.dp(c, 3), Theme.dp(c, 7), Theme.dp(c, 3));
      score.setGravity(Gravity.CENTER);
      FrameLayout.LayoutParams slp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.LEFT);
      slp.setMargins(Theme.dp(c, 7), Theme.dp(c, 7), 0, 0);
      poster.addView(score, slp);

      soon = Theme.bold(c, "Soon", 10.5f, Theme.TEXT);
      soon.setBackground(Theme.round(0x99000000, 999, c));
      soon.setPadding(Theme.dp(c, 7), Theme.dp(c, 3), Theme.dp(c, 7), Theme.dp(c, 3));
      FrameLayout.LayoutParams solp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.LEFT);
      solp.setMargins(Theme.dp(c, 7), Theme.dp(c, 7), 0, 0);
      poster.addView(soon, solp);

      fmt = Theme.bold(c, "", 10.5f, Theme.TEXT);
      fmt.setBackground(Theme.round(0x99000000, 999, c));
      fmt.setPadding(Theme.dp(c, 7), Theme.dp(c, 3), Theme.dp(c, 7), Theme.dp(c, 3));
      FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.RIGHT);
      flp.setMargins(0, Theme.dp(c, 7), Theme.dp(c, 7), 0);
      poster.addView(fmt, flp);

      audioRow = new LinearLayout(c);
      audioRow.setOrientation(HORIZONTAL);
      audioChip1 = audioChip(c, R.drawable.ic_k_cc);
      subCount = (TextView) audioChip1.getChildAt(1);
      audioChip2 = audioChip(c, R.drawable.ic_k_mic);
      dubCount = (TextView) audioChip2.getChildAt(1);
      audioRow.addView(audioChip1);
      LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(-2, -2);
      gap.setMargins(Theme.dp(c, 4), 0, 0, 0);
      audioRow.addView(audioChip2, gap);
      FrameLayout.LayoutParams alp = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.LEFT);
      alp.setMargins(Theme.dp(c, 7), 0, 0, Theme.dp(c, 7));
      poster.addView(audioRow, alp);

      quick = Theme.iconButton(c, R.drawable.ic_k_plus, 28, 14, 0xCC0B0B0B, Theme.LINE, Theme.TEXT, null);
      FrameLayout.LayoutParams qlp = new FrameLayout.LayoutParams(Theme.dp(c, 28), Theme.dp(c, 28), Gravity.BOTTOM | Gravity.RIGHT);
      qlp.setMargins(0, 0, Theme.dp(c, 7), Theme.dp(c, 7));
      poster.addView(quick, qlp);

      progressBar = new View(c);
      progressBar.setBackgroundColor(0x40F8F8F8);
      progressFill = new View(c);
      progressFill.setBackgroundColor(Theme.TEXT);
      FrameLayout.LayoutParams pblp = new FrameLayout.LayoutParams(-1, Theme.dp(c, 3), Gravity.BOTTOM);
      poster.addView(progressBar, pblp);

      addView(poster);

      title = Theme.bold(c, "", 12.5f, Theme.TEXT);
      Theme.maxLines(title, 2);
      title.setPadding(0, Theme.dp(c, 8), 0, 0);
      addView(title, new LinearLayout.LayoutParams(Theme.dp(c, widthDp), -2));

      meta = Theme.text(c, "", 11f, Theme.TEXT2, Typeface.NORMAL);
      Theme.single(meta);
      meta.setPadding(0, Theme.dp(c, 3), 0, 0);
      addView(meta, new LinearLayout.LayoutParams(Theme.dp(c, widthDp), -2));

      poster.setOnClickListener(v -> { if (data != null) app.openAnime(data.optInt("id"), null); });
      title.setOnClickListener(v -> { if (data != null) app.openAnime(data.optInt("id"), null); });
    }

    private static LinearLayout audioChip(Context c, int iconRes) {
      LinearLayout l = new LinearLayout(c);
      l.setOrientation(HORIZONTAL);
      l.setGravity(Gravity.CENTER_VERTICAL);
      l.setBackground(Theme.round(0xCC000000, 999, c));
      l.setPadding(Theme.dp(c, 5), Theme.dp(c, 2), Theme.dp(c, 6), Theme.dp(c, 2));
      ImageView ic = Theme.iconNoLp(c, iconRes, 10, Theme.TEXT);
      l.addView(ic);
      TextView t = Theme.bold(c, "", 9.5f, Theme.TEXT);
      LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
      lp.setMargins(Theme.dp(c, 3), 0, 0, 0);
      l.addView(t, lp);
      return l;
    }

    public void bind(JSONObject a, Media.Audio audio) {
      data = a;
      targetWidthPx = Theme.dp(getContext(), widthDp);
      Img.load(cover, app.abs(Media.poster(a).isEmpty() ? Media.big(a) : Media.poster(a)), targetWidthPx);
      String sc = Media.score(a);
      boolean soonFlag = "NOT_YET_RELEASED".equals(a.optString("status"));
      score.setVisibility(sc.isEmpty() ? GONE : VISIBLE);
      soon.setVisibility(sc.isEmpty() && soonFlag ? VISIBLE : GONE);
      score.setText(sc);
      String format = Media.pretty(a.optString("format", ""));
      fmt.setVisibility(format.isEmpty() ? GONE : VISIBLE);
      fmt.setText(format);
      title.setText(Media.name(a));
      int year = a.optInt("seasonYear", 0);
      String eps = Media.eps(a);
      StringBuilder m = new StringBuilder();
      if (year > 0) m.append(year);
      if (!eps.isEmpty()) { if (m.length() > 0) m.append(" · "); m.append(eps); }
      if (m.length() == 0) m.append(Media.studio(a));
      meta.setText(m.toString());
      int sub = audio == null ? 0 : audio.sub, dub = audio == null ? 0 : audio.dub;
      audioRow.setVisibility(sub > 0 || dub > 0 ? VISIBLE : GONE);
      audioChip1.setVisibility(sub > 0 ? VISIBLE : GONE);
      audioChip2.setVisibility(dub > 0 ? VISIBLE : GONE);
      subCount.setText(sub > 0 ? String.valueOf(sub) : "");
      dubCount.setText(dub > 0 ? String.valueOf(dub) : "");
      boolean inList = app.store.inList(a.optInt("id"));
      ((ImageView) quick.getChildAt(0)).setImageResource(inList ? R.drawable.ic_k_check : R.drawable.ic_k_plus);
      quick.setOnClickListener(v -> {
        app.store.toggleList(a.optInt("id"));
        ((ImageView) quick.getChildAt(0)).setImageResource(app.store.inList(a.optInt("id"))
            ? R.drawable.ic_k_check : R.drawable.ic_k_plus);
        app.toast(app.store.inList(a.optInt("id")) ? "Added to My list" : "Removed from My list");
      });
      quick.setVisibility(VISIBLE);
      progressBar.setVisibility(GONE);
    }
  }

  /** Landscape continue-watching card with resume point and dismiss. */
  public static class ProgressCard extends LinearLayout {
    public ProgressCard(PhoneApp app, JSONObject a, JSONObject slot) {
      super(app.activity);
      Context c = app.activity;
      setOrientation(VERTICAL);
      int w = 224;
      setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, w), -2));

      FrameLayout box = new FrameLayout(c);
      Theme.roundClip(box, 12, c);
      box.setBackground(Theme.round(Theme.BG1, 12, c));
      box.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, w), Theme.dp(c, 126)));
      ImageView cover = new ImageView(c);
      cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
      Img.load(cover, app.abs(Media.banner(a)), Theme.dp(c, w));
      box.addView(cover, new FrameLayout.LayoutParams(-1, -1));

      View shade = new View(c);
      shade.setBackground(Theme.gradient(new int[]{0xE6000000, 0x22000000}, 0, c));
      box.addView(shade, new FrameLayout.LayoutParams(-1, -1));

      int ep = slot == null ? 1 : slot.optInt("ep", 1);
      double t = slot == null ? 0 : slot.optDouble("t", 0);
      double dur = slot == null ? 0 : slot.optDouble("dur", 0);
      int total = a.optInt("episodes", 0);
      String label = "Episode " + ep + (total > 0 ? " of " + total : "");
      if (dur > 0 && t > 0) {
        int left = Math.max(1, (int) Math.round((dur - t) / 60.0));
        label += " · " + left + "m left";
      }

      TextView tl = Theme.bold(c, Media.name(a), 13.5f, Theme.TEXT);
      Theme.maxLines(tl, 2);
      FrameLayout.LayoutParams tlp = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.LEFT);
      tlp.setMargins(Theme.dp(c, 11), 0, Theme.dp(c, 34), Theme.dp(c, 24));
      box.addView(tl, tlp);
      TextView sub = Theme.medium(c, label, 11f, Theme.TEXT2);
      FrameLayout.LayoutParams slp = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.LEFT);
      slp.setMargins(Theme.dp(c, 11), 0, Theme.dp(c, 11), Theme.dp(c, 9));
      box.addView(sub, slp);

      View track = new View(c);
      track.setBackgroundColor(0x40F8F8F8);
      FrameLayout.LayoutParams trlp = new FrameLayout.LayoutParams(-1, Theme.dp(c, 3), Gravity.BOTTOM);
      box.addView(track, trlp);
      View fill = new View(c);
      fill.setBackgroundColor(Theme.TEXT);
      float pct = dur > 0 ? (float) Math.min(1, t / dur) : 0f;
      FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(0, Theme.dp(c, 3), Gravity.BOTTOM);
      flp.width = Math.max(Theme.dp(c, 4), Math.round(Theme.dpf(c, w) * pct));
      box.addView(fill, flp);

      Theme.FrameIcon x = Theme.iconButton(c, R.drawable.ic_k_x, 26, 12, 0xCC000000, 0, Theme.TEXT, v -> {
        app.store.hideFromContinue(a.optInt("id"));
        ViewGroup parent = (ViewGroup) getParent();
        if (parent != null) parent.removeView(this);
      });
      FrameLayout.LayoutParams xlp = new FrameLayout.LayoutParams(Theme.dp(c, 26), Theme.dp(c, 26), Gravity.TOP | Gravity.RIGHT);
      xlp.setMargins(0, Theme.dp(c, 6), Theme.dp(c, 6), 0);
      box.addView(x, xlp);
      box.setOnClickListener(v -> app.openWatch(a.optInt("id"), ep, (int) Math.round(t)));
      addView(box);
    }
  }

  /** Manga poster card. */
  public static class MangaCard extends LinearLayout {
    private final ImageView cover;
    private final TextView title, meta;
    private JSONObject data;
    private final PhoneApp app;
    private final int widthDp;

    public MangaCard(PhoneApp app, int widthDp) {
      super(app.activity);
      this.app = app;
      this.widthDp = widthDp;
      Context c = app.activity;
      setOrientation(VERTICAL);
      FrameLayout poster = new FrameLayout(c);
      Theme.roundClip(poster, 12, c);
      poster.setBackground(Theme.round(Theme.BG1, 12, c));
      poster.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, widthDp), Math.round(Theme.dpf(c, widthDp) * 1.5f)));
      cover = new ImageView(c);
      cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
      poster.addView(cover, new FrameLayout.LayoutParams(-1, -1));
      TextView fmt = Theme.bold(c, "Manga", 10.5f, Theme.TEXT);
      fmt.setBackground(Theme.round(0x99000000, 999, c));
      fmt.setPadding(Theme.dp(c, 7), Theme.dp(c, 3), Theme.dp(c, 7), Theme.dp(c, 3));
      FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.RIGHT);
      flp.setMargins(0, Theme.dp(c, 7), Theme.dp(c, 7), 0);
      poster.addView(fmt, flp);
      addView(poster);
      title = Theme.bold(c, "", 12.5f, Theme.TEXT);
      Theme.maxLines(title, 2);
      title.setPadding(0, Theme.dp(c, 8), 0, 0);
      addView(title, new LinearLayout.LayoutParams(Theme.dp(c, widthDp), -2));
      meta = Theme.medium(c, "", 11f, Theme.TEXT2);
      Theme.single(meta);
      meta.setPadding(0, Theme.dp(c, 3), 0, 0);
      addView(meta, new LinearLayout.LayoutParams(Theme.dp(c, widthDp), -2));
      poster.setOnClickListener(v -> { if (data != null) app.openManga(data.optString("id")); });
      title.setOnClickListener(v -> { if (data != null) app.openManga(data.optString("id")); });
    }

    public void bind(JSONObject m) {
      data = m;
      String url = Media.str(m, "coverSmall", Media.str(m, "cover", Media.str(m, "coverExternal", "")));
      Img.load(cover, app.abs(url), Theme.dp(getContext(), widthDp));
      title.setText(Media.str(m, "title", ""));
      StringBuilder line = new StringBuilder();
      int year = m.optInt("year", 0);
      if (year > 0) line.append(year);
      String last = m.optString("lastChapter", "");
      if (!last.isEmpty() && !"null".equals(last)) {
        if (line.length() > 0) line.append(" · ");
        line.append("Chapter ").append(last);
      }
      meta.setText(line.length() > 0 ? line.toString() : "Manga");
    }
  }
}
