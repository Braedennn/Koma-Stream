package com.koma.app.phone;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import android.view.ViewGroup;

/** A wrapping row for chips, tags and genre pills. */
public class FlowLayout extends ViewGroup {
  private int hGap, vGap;

  public FlowLayout(Context context) { super(context); }

  public FlowLayout(Context context, AttributeSet attrs) { super(context, attrs); }

  public void setGaps(int horizontalPx, int verticalPx) {
    hGap = horizontalPx;
    vGap = verticalPx;
  }

  @Override protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
    int width = MeasureSpec.getSize(widthMeasureSpec);
    int height = 0, lineWidth = 0, lineHeight = 0;
    int count = getChildCount();
    for (int i = 0; i < count; i++) {
      View child = getChildAt(i);
      if (child.getVisibility() == GONE) continue;
      measureChild(child, MeasureSpec.makeMeasureSpec(Math.max(0, width - getPaddingLeft() - getPaddingRight()), MeasureSpec.AT_MOST),
          heightMeasureSpec);
      int cw = child.getMeasuredWidth(), ch = child.getMeasuredHeight();
      if (lineWidth > 0 && lineWidth + hGap + cw > width - getPaddingLeft() - getPaddingRight()) {
        height += lineHeight + vGap;
        lineWidth = 0;
        lineHeight = 0;
      }
      if (lineWidth > 0) lineWidth += hGap;
      lineWidth += cw;
      lineHeight = Math.max(lineHeight, ch);
    }
    height += lineHeight;
    height += getPaddingTop() + getPaddingBottom();
    int w = MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.EXACTLY ? width
        : Math.min(width, lineWidth + getPaddingLeft() + getPaddingRight());
    setMeasuredDimension(w, resolveSize(height, heightMeasureSpec));
  }

  @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
    int maxWidth = r - l - getPaddingLeft() - getPaddingRight();
    int x = 0, y = getPaddingTop(), lineHeight = 0;
    int count = getChildCount();
    for (int i = 0; i < count; i++) {
      View child = getChildAt(i);
      if (child.getVisibility() == GONE) continue;
      int cw = child.getMeasuredWidth(), ch = child.getMeasuredHeight();
      if (x > 0 && x + hGap + cw > maxWidth) {
        x = 0;
        y += lineHeight + vGap;
        lineHeight = 0;
      }
      if (x > 0) x += hGap;
      child.layout(getPaddingLeft() + x, y, getPaddingLeft() + x + cw, y + ch);
      x += cw;
      lineHeight = Math.max(lineHeight, ch);
    }
  }
}
