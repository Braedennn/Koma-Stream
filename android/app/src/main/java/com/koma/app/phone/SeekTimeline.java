package com.koma.app.phone;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.MotionEvent;
import android.view.View;

/** Thin video timeline with a small dot thumb, like the web player's seek bar. */
public final class SeekTimeline extends View {
  public interface Listener {
    void onSeekStart();
    void onSeek(float fraction);
    void onSeekEnd(float fraction);
  }

  private final Paint trackPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
  private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
  private final Paint thumbPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
  private final float trackH;
  private final float dotR;
  private final float padH;
  private final int minHeight;
  private float fraction = 0f;
  private boolean dragging = false;
  private Listener listener;

  public SeekTimeline(Context context) {
    super(context);
    float d = context.getResources().getDisplayMetrics().density;
    trackH = 3f * d;
    dotR = 5.5f * d;
    padH = dotR + 4f * d;
    minHeight = Math.round(24f * d);
    trackPaint.setColor(0x44F8F8F8);
    fillPaint.setColor(Theme.TEXT);
    thumbPaint.setColor(Theme.TEXT);
    setClickable(true);
    setFocusable(true);
  }

  public void setListener(Listener listener) {
    this.listener = listener;
  }

  /** Called from playback ticks; ignored while the viewer is dragging the dot. */
  public void setFraction(float value) {
    if (dragging) return;
    value = Math.max(0f, Math.min(1f, value));
    if (Math.abs(value - fraction) < 0.0005f) return;
    fraction = value;
    invalidate();
  }

  @Override protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
    int h = MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.EXACTLY
        ? MeasureSpec.getSize(heightMeasureSpec) : minHeight;
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), h);
  }

  @Override protected void onDraw(Canvas canvas) {
    super.onDraw(canvas);
    float cy = getHeight() / 2f;
    float left = padH;
    float right = getWidth() - padH;
    float width = right - left;
    if (width <= 0) return;
    float cx = left + fraction * width;
    float half = trackH / 2f;
    canvas.drawRoundRect(new RectF(left, cy - half, right, cy + half), half, half, trackPaint);
    if (fraction > 0f) {
      float end = Math.max(left + half, cx);
      canvas.drawRoundRect(new RectF(left, cy - half, end, cy + half), half, half, fillPaint);
    }
    canvas.drawCircle(cx, cy, dotR, thumbPaint);
  }

  private float fractionAt(float x) {
    float left = padH;
    float right = getWidth() - padH;
    if (right <= left) return 0f;
    return Math.max(0f, Math.min(1f, (x - left) / (right - left)));
  }

  @Override public boolean onTouchEvent(MotionEvent event) {
    switch (event.getActionMasked()) {
      case MotionEvent.ACTION_DOWN:
        if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
        dragging = true;
        fraction = fractionAt(event.getX());
        invalidate();
        if (listener != null) listener.onSeekStart();
        if (listener != null) listener.onSeek(fraction);
        return true;
      case MotionEvent.ACTION_MOVE:
        if (dragging) {
          fraction = fractionAt(event.getX());
          invalidate();
          if (listener != null) listener.onSeek(fraction);
        }
        return true;
      case MotionEvent.ACTION_UP:
      case MotionEvent.ACTION_CANCEL:
        if (dragging) {
          dragging = false;
          fraction = fractionAt(event.getX());
          invalidate();
          if (listener != null) listener.onSeekEnd(fraction);
          if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(false);
        }
        return true;
      default:
        return super.onTouchEvent(event);
    }
  }
}
