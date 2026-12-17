package com.koma.app.phone;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The Sage design tokens and small view builders the web UI uses, in native form. */
public final class Theme {
  public static final int BG = 0xFF000000;
  public static final int BG1 = 0xFF0B0B0B;
  public static final int BG2 = 0xFF141414;
  public static final int BG3 = 0xFF3A3A3A;
  public static final int LINE = 0x1AF8F8F8;
  public static final int LINE2 = 0xFF3A3A3A;
  public static final int TEXT = 0xFFF8F8F8;
  public static final int TEXT2 = 0xFF9E9E9E;
  public static final int TEXT3 = 0xFF8B95A5;
  public static final int PRIMARY = 0xFFF8F8F8;
  public static final int PRIMARY_FG = 0xFF242424;
  public static final int STAR = 0xFFFDB770;
  public static final int GOOD = 0xFF00BC7D;
  public static final int LIVE = 0xFFF1383E;
  public static final int ONE = 0xFFFDB770;
  public static final int TWO = 0xFF6FA5CB;
  public static final int THREE = 0xFFDD003F;
  public static final int SOFT = 0x1FF8F8F8;

  private Theme() {}

  public static int dp(Context c, float v) {
    return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v,
        c.getResources().getDisplayMetrics()));
  }

  public static float dpf(Context c, float v) {
    return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v,
        c.getResources().getDisplayMetrics());
  }

  public static GradientDrawable round(int color, float radiusDp, Context c) {
    GradientDrawable g = new GradientDrawable();
    g.setColor(color);
    g.setCornerRadius(dpf(c, radiusDp));
    return g;
  }

  public static GradientDrawable roundStroke(int fill, float radiusDp, int stroke, float strokeDp, Context c) {
    GradientDrawable g = round(fill, radiusDp, c);
    g.setStroke(Math.max(1, dp(c, strokeDp)), stroke);
    return g;
  }

  public static GradientDrawable circle(int color, Context c) {
    GradientDrawable g = new GradientDrawable();
    g.setShape(GradientDrawable.OVAL);
    g.setColor(color);
    return g;
  }

  public static GradientDrawable circleStroke(int fill, int stroke, float strokeDp, Context c) {
    GradientDrawable g = circle(fill, c);
    g.setStroke(Math.max(1, dp(c, strokeDp)), stroke);
    return g;
  }

  public static GradientDrawable gradient(int[] colors, float radiusDp, Context c) {
    GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, colors);
    g.setCornerRadius(dpf(c, radiusDp));
    return g;
  }

  public static void roundClip(View v, float radiusDp, Context c) {
    final float r = dpf(c, radiusDp);
    v.setOutlineProvider(new ViewOutlineProvider() {
      @Override public void getOutline(View view, Outline outline) {
        outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), r);
      }
    });
    v.setClipToOutline(true);
  }

  public static TextView text(Context c, CharSequence value, float sp, int color, int style) {
    TextView v = new TextView(c);
    v.setText(value);
    v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
    v.setTextColor(color);
    v.setTypeface(Typeface.create("sans-serif", style));
    v.setLineSpacing(dpf(c, 1.5f), 1f);
    v.setIncludeFontPadding(false);
    return v;
  }

  public static TextView bold(Context c, CharSequence value, float sp, int color) {
    return text(c, value, sp, color, Typeface.BOLD);
  }

  public static TextView medium(Context c, CharSequence value, float sp, int color) {
    return text(c, value, sp, color, Typeface.NORMAL);
  }

  public static TextView single(TextView v) {
    v.setSingleLine(true);
    v.setEllipsize(TextUtils.TruncateAt.END);
    return v;
  }

  public static TextView maxLines(TextView v, int lines) {
    v.setMaxLines(lines);
    v.setEllipsize(TextUtils.TruncateAt.END);
    return v;
  }

  public static ImageView icon(Context c, int res, int sizeDp, int color) {
    ImageView iv = new ImageView(c);
    iv.setImageResource(res);
    iv.setColorFilter(color);
    iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(c, sizeDp), dp(c, sizeDp));
    iv.setLayoutParams(lp);
    return iv;
  }

  public static ImageView iconNoLp(Context c, int res, int sizeDp, int color) {
    ImageView iv = new ImageView(c);
    iv.setImageResource(res);
    iv.setColorFilter(color);
    iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
    iv.setLayoutParams(new ViewGroup.LayoutParams(dp(c, sizeDp), dp(c, sizeDp)));
    return iv;
  }

  public static LinearLayout row(Context c) {
    LinearLayout l = new LinearLayout(c);
    l.setOrientation(LinearLayout.HORIZONTAL);
    l.setGravity(Gravity.CENTER_VERTICAL);
    return l;
  }

  public static LinearLayout column(Context c) {
    LinearLayout l = new LinearLayout(c);
    l.setOrientation(LinearLayout.VERTICAL);
    return l;
  }

  public static LinearLayout.LayoutParams lp(int w, int h) {
    return new LinearLayout.LayoutParams(w, h);
  }

  public static LinearLayout.LayoutParams lp(int w, int h, float weight) {
    return new LinearLayout.LayoutParams(w, h, weight);
  }

  public static LinearLayout.LayoutParams match() {
    return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
  }

  public static LinearLayout.LayoutParams matchFull() {
    return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
  }

  public static LinearLayout.LayoutParams wrap() {
    return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
  }

  public static void margins(View v, int l, int t, int r, int b) {
    ViewGroup.LayoutParams p = v.getLayoutParams();
    if (p instanceof ViewGroup.MarginLayoutParams) {
      ((ViewGroup.MarginLayoutParams) p).setMargins(dp(v.getContext(), l), dp(v.getContext(), t),
          dp(v.getContext(), r), dp(v.getContext(), b));
    }
  }

  public static void marginPx(View v, int l, int t, int r, int b) {
    ViewGroup.LayoutParams p = v.getLayoutParams();
    if (p instanceof ViewGroup.MarginLayoutParams) {
      ((ViewGroup.MarginLayoutParams) p).setMargins(l, t, r, b);
    }
  }

  public static View spacer(Context c, int dp) {
    View v = new View(c);
    v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(c, dp)));
    return v;
  }

  public static View hspacer(Context c, int dp) {
    View v = new View(c);
    v.setLayoutParams(new LinearLayout.LayoutParams(dp(c, dp), 1));
    return v;
  }

  /** A small rounded pill used for badges, meta facts and filter chips. */
  public static TextView chip(Context c, CharSequence text, float sp, int fg, int fill, int stroke) {
    TextView t = text(c, text, sp, fg, Typeface.BOLD);
    t.setGravity(Gravity.CENTER);
    t.setSingleLine(true);
    t.setPadding(dp(c, 9), dp(c, 5), dp(c, 9), dp(c, 5));
    t.setBackground(stroke == 0 ? round(fill, 999, c) : roundStroke(fill, 999, stroke, 1, c));
    return t;
  }

  public static TextView chip(Context c, CharSequence text, float sp, int fg, int fill) {
    return chip(c, text, sp, fg, fill, 0);
  }

  /** A pill-shaped button with optional leading icon, styled like the web .btn. */
  public static LinearLayout button(Context c, CharSequence label, Integer iconRes, boolean primary, boolean small,
                                    float weight, View.OnClickListener click) {
    LinearLayout b = row(c);
    b.setGravity(Gravity.CENTER);
    b.setOrientation(LinearLayout.HORIZONTAL);
    int h = dp(c, small ? 34 : 42);
    b.setMinimumHeight(h);
    b.setPadding(dp(c, small ? 12 : 16), 0, dp(c, small ? 12 : 16), 0);
    b.setBackground(primary ? round(PRIMARY, 999, c) : roundStroke(0x14F8F8F8, 999, LINE, 1, c));
    b.setClickable(true);
    b.setFocusable(true);
    if (iconRes != null && iconRes != 0) {
      ImageView ic = icon(c, iconRes, small ? 14 : 15, primary ? PRIMARY_FG : TEXT);
      b.addView(ic);
      View gap = hspacer(c, 6);
      b.addView(gap);
    }
    TextView tv = bold(c, label, small ? 12 : 13, primary ? PRIMARY_FG : TEXT);
    tv.setSingleLine(true);
    b.addView(tv);
    b.setOnClickListener(click);
    b.setLayoutParams(new LinearLayout.LayoutParams(weight > 0 ? 0 : ViewGroup.LayoutParams.WRAP_CONTENT,
        h, weight > 0 ? weight : 0f));
    return b;
  }

  public static LinearLayout button(Context c, CharSequence label, Integer iconRes, boolean primary, View.OnClickListener click) {
    return button(c, label, iconRes, primary, false, 0, click);
  }

  /** Square icon button with a dark circular surface. */
  public static FrameIcon iconButton(Context c, int iconRes, float sizeDp, float iconDp, int fill, int stroke,
                                     int color, View.OnClickListener click) {
    FrameIcon f = new FrameIcon(c);
    f.setBackground(stroke == 0 ? circle(fill, c) : circleStroke(fill, stroke, 1, c));
    f.addView(iconNoLp(c, iconRes, Math.round(iconDp), color), new android.widget.FrameLayout.LayoutParams(
        dp(c, Math.round(iconDp)), dp(c, Math.round(iconDp)), Gravity.CENTER));
    f.setLayoutParams(new LinearLayout.LayoutParams(dp(c, sizeDp), dp(c, Math.round(sizeDp))));
    f.setOnClickListener(click);
    f.setClickable(true);
    return f;
  }

  public static class FrameIcon extends android.widget.FrameLayout {
    public FrameIcon(Context c) { super(c); }
  }

  public static LinearLayout.LayoutParams weighted(float weight) {
    return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, weight);
  }

  public static LinearLayout.LayoutParams weightedMatch(float weight) {
    return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight);
  }

  public static int colorAlpha(int color, float alpha) {
    return Color.argb(Math.round(alpha * 255), Color.red(color), Color.green(color), Color.blue(color));
  }
}
