package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Manga chapter reader: paged or continuous strips, fit page/width and chapter navigation. */
public final class MangaReaderScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private final String chapterId;
  private final String route;
  private boolean alive = true;
  private int page = 1;
  private int total = 1;
  private String pageBase = "";
  private String mangaId = "";
  private String mangaTitle = "", cover = "";
  private JSONObject chapter;
  private final List<JSONObject> chapters = new ArrayList<>();
  private String mode = "paged";
  private String fit = "width";
  private FrameLayout root, stage;
  private ScrollView pagedScroll;
  private ImageView pagedImage;
  private RecyclerView continuous;
  private ContinuousAdapter continuousAdapter;
  private TextView titleView, chapterView, pageSelect, percentView;
  private LinearLayout toolsRow, navRow;
  private Theme.FrameIcon prevPageBtn, nextPageBtn;
  private Theme.FrameIcon prevChapterBtn, nextChapterBtn;
  private int screenWidth;

  public MangaReaderScreen(PhoneApp app, String chapterId, String route) {
    this.app = app;
    this.chapterId = chapterId;
    this.route = route;
    android.net.Uri uri = android.net.Uri.parse(route);
    try { page = Math.max(1, Integer.parseInt(uri.getQueryParameter("page") == null ? "1" : uri.getQueryParameter("page"))); } catch (Exception ignored) {}
    mode = app.store.getString("mangaMode", "paged");
    fit = app.store.getString("mangaFit", "width");
  }

  @Override public View build() {
    Context c = app.activity;
    screenWidth = c.getResources().getDisplayMetrics().widthPixels;
    root = new FrameLayout(c);
    root.setBackgroundColor(Theme.BG);

    LinearLayout shell = new LinearLayout(c);
    shell.setOrientation(LinearLayout.VERTICAL);
    shell.setBackgroundColor(Theme.BG);
    root.addView(shell, new FrameLayout.LayoutParams(-1, -1));

    // Toolbar: title + chapter nav.
    LinearLayout toolbar = Theme.row(c);
    toolbar.setPadding(Theme.dp(c, 16), Theme.dp(c, 12), Theme.dp(c, 16), Theme.dp(c, 8));
    LinearLayout titleBox = Theme.row(c);
    titleBox.addView(Theme.iconNoLp(c, R.drawable.ic_k_left, 16, Theme.TEXT2));
    LinearLayout titleCol = new LinearLayout(c);
    titleCol.setOrientation(LinearLayout.VERTICAL);
    titleCol.setPadding(Theme.dp(c, 8), 0, 0, 0);
    titleView = Theme.bold(c, "Opening chapter…", 13.5f, Theme.TEXT);
    Theme.single(titleView);
    chapterView = Theme.medium(c, "", 11.5f, Theme.TEXT2);
    Theme.single(chapterView);
    titleCol.addView(titleView);
    titleCol.addView(chapterView);
    titleBox.addView(titleCol, new LinearLayout.LayoutParams(0, -2, 1f));
    titleBox.setOnClickListener(v -> openManga());
    toolbar.addView(titleBox, new LinearLayout.LayoutParams(0, -2, 1f));
    navRow = Theme.row(c);
    prevChapterBtn = Theme.iconButton(c, R.drawable.ic_k_left, 34, 15, Theme.BG1, Theme.LINE, Theme.TEXT, v -> stepChapter(1));
    nextChapterBtn = Theme.iconButton(c, R.drawable.ic_k_right, 34, 15, Theme.BG1, Theme.LINE, Theme.TEXT, v -> stepChapter(-1));
    navRow.addView(prevChapterBtn);
    navRow.addView(Theme.hspacer(c, 6));
    navRow.addView(nextChapterBtn);
    toolbar.addView(navRow);
    shell.addView(toolbar, new LinearLayout.LayoutParams(-1, -2));

    // Reading mode tools.
    toolsRow = Theme.row(c);
    toolsRow.setPadding(Theme.dp(c, 16), Theme.dp(c, 2), Theme.dp(c, 16), Theme.dp(c, 8));
    shell.addView(toolsRow, new LinearLayout.LayoutParams(-1, -2));

    // Page bar.
    LinearLayout pageBar = Theme.row(c);
    pageBar.setPadding(Theme.dp(c, 16), Theme.dp(c, 2), Theme.dp(c, 16), Theme.dp(c, 8));
    prevPageBtn = Theme.iconButton(c, R.drawable.ic_k_left, 32, 14, Theme.BG1, Theme.LINE, Theme.TEXT, v -> showPage(page - 1, true));
    pageBar.addView(prevPageBtn);
    pageSelect = Theme.bold(c, "Page 1", 12.5f, Theme.TEXT);
    pageSelect.setPadding(Theme.dp(c, 10), 0, Theme.dp(c, 10), 0);
    pageSelect.setBackground(Theme.roundStroke(Theme.BG1, 9, Theme.LINE, 1, c));
    pageSelect.setPadding(Theme.dp(c, 12), Theme.dp(c, 6), Theme.dp(c, 12), Theme.dp(c, 6));
    pageSelect.setOnClickListener(v -> choosePage());
    pageBar.addView(pageSelect);
    nextPageBtn = Theme.iconButton(c, R.drawable.ic_k_right, 32, 14, Theme.BG1, Theme.LINE, Theme.TEXT, v -> showPage(page + 1, true));
    pageBar.addView(nextPageBtn);
    pageBar.addView(Theme.hspacer(c, 8));
    percentView = Theme.medium(c, "", 11.5f, Theme.TEXT2);
    pageBar.addView(percentView, new LinearLayout.LayoutParams(0, -2, 1f));
    shell.addView(pageBar, new LinearLayout.LayoutParams(-1, -2));

    // Stage.
    stage = new FrameLayout(c);
    stage.setBackgroundColor(Theme.BG);
    shell.addView(stage, new LinearLayout.LayoutParams(-1, 0, 1f));

    pagedScroll = new ScrollView(c);
    pagedScroll.setBackgroundColor(Theme.BG);
    pagedScroll.setVerticalScrollBarEnabled(false);
    FrameLayout pagedWrap = new FrameLayout(c);
    pagedImage = new ImageView(c);
    pagedImage.setAdjustViewBounds(true);
    pagedImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
    pagedImage.setBackgroundColor(Theme.BG);
    pagedImage.setLayoutParams(new FrameLayout.LayoutParams(-1, -2));
    pagedWrap.addView(pagedImage, new FrameLayout.LayoutParams(-1, -2));
    pagedScroll.addView(pagedWrap, new FrameLayout.LayoutParams(-1, -2));
    stage.addView(pagedScroll, new FrameLayout.LayoutParams(-1, -1));

    continuous = new RecyclerView(c);
    continuous.setLayoutManager(new LinearLayoutManager(c));
    continuous.setBackgroundColor(Theme.BG);
    continuous.setVerticalScrollBarEnabled(false);
    continuousAdapter = new ContinuousAdapter();
    continuous.setAdapter(continuousAdapter);
    continuous.addOnScrollListener(new RecyclerView.OnScrollListener() {
      @Override public void onScrolled(@NonNull RecyclerView rv, int dx, int dy) {
        if (!"continuous".equals(mode)) return;
        LinearLayoutManager lm = (LinearLayoutManager) rv.getLayoutManager();
        if (lm == null) return;
        int first = lm.findFirstVisibleItemPosition();
        if (first >= 0 && first + 1 != page) {
          page = first + 1;
          paintPageBar();
          saveProgress();
        }
      }
    });
    continuous.setVisibility(View.GONE);
    stage.addView(continuous, new FrameLayout.LayoutParams(-1, -1));

    paintTools();
    loadChapter();
    return root;
  }

  private void paintTools() {
    Context c = app.activity;
    toolsRow.removeAllViews();
    String[] modes = {"paged", "continuous"};
    String[] mlabels = {"Paged", "Continuous"};
    for (int i = 0; i < 2; i++) {
      final String key = modes[i];
      toolsRow.addView(modeButton(c, mlabels[i], key.equals(mode), v -> {
        mode = key;
        app.store.setString("mangaMode", mode);
        paintTools();
        applyMode();
      }));
      toolsRow.addView(Theme.hspacer(c, 6));
    }
    if ("paged".equals(mode)) {
      for (String[] f : new String[][]{{"screen", "Fit page"}, {"width", "Fit width"}}) {
        final String key = f[0];
        toolsRow.addView(modeButton(c, f[1], key.equals(fit), v -> {
          fit = key;
          app.store.setString("mangaFit", fit);
          paintTools();
          applyFit();
        }));
        toolsRow.addView(Theme.hspacer(c, 6));
      }
    }
  }

  private LinearLayout modeButton(Context c, String label, boolean active, View.OnClickListener click) {
    LinearLayout b = Theme.row(c);
    b.setBackground(active ? Theme.round(Theme.TEXT, 999, c) : Theme.roundStroke(Theme.BG1, 999, Theme.LINE, 1, c));
    b.setPadding(Theme.dp(c, 11), Theme.dp(c, 6), Theme.dp(c, 11), Theme.dp(c, 6));
    b.addView(Theme.bold(c, label, 11.5f, active ? Theme.PRIMARY_FG : Theme.TEXT));
    b.setOnClickListener(click);
    return b;
  }

  private void loadChapter() {
    app.api.get("/api/manga/chapter/" + chapterId, new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive || !(value instanceof JSONObject)) return;
        JSONObject d = (JSONObject) value;
        chapter = d.optJSONObject("chapter");
        mangaId = d.optString("mangaId", "");
        total = Math.max(1, d.optInt("pages", 1));
        pageBase = d.optString("pageBase", "");
        JSONObject saved = app.store.mangaProgress(mangaId);
        if (route.indexOf("page=") < 0 && saved != null && chapterId.equals(saved.optString("chapterId", ""))) {
          page = Math.max(1, saved.optInt("page", 1));
        }
        page = Math.max(1, Math.min(total, page));
        labelChapter();
        paintPageBar();
        applyMode();
        loadMangaMeta();
      }
      @Override public void fail(String message) {
        if (alive) app.toast("Couldn't open this chapter: " + message);
      }
    });
  }

  private void loadMangaMeta() {
    final String[] pending = {"2"};
    final Runnable done = () -> { if (--pendingInt[0] == 0 && alive) { labelChapter(); paintChapterNav(); } };
    pendingInt[0] = 2;
    app.api.get("/api/manga/" + mangaId, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONObject m = (JSONObject) value;
          mangaTitle = Media.str(m, "title", "");
          cover = Media.str(m, "cover", Media.str(m, "coverSmall", ""));
        }
        done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
    app.api.get("/api/manga/" + mangaId + "/chapters", new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONArray arr = ((JSONObject) value).optJSONArray("chapters");
          chapters.clear();
          if (arr != null) for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null) chapters.add(o);
          }
        }
        done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
  }

  private final int[] pendingInt = {0};

  private void labelChapter() {
    titleView.setText(mangaTitle.isEmpty() ? "Manga" : mangaTitle);
    String n = chapter == null ? "" : chapter.optString("chapter", "");
    String ch = n.isEmpty() || "null".equals(n) ? "Oneshot" : "Chapter " + n;
    String t = chapter == null ? "" : Media.str(chapter, "title", "");
    chapterView.setText(ch + (t.isEmpty() ? "" : " · " + t));
  }

  private void paintChapterNav() {
    int index = -1;
    for (int i = 0; i < chapters.size(); i++) {
      if (chapterId.equals(chapters.get(i).optString("id", ""))) { index = i; break; }
    }
    // Feed is newest first: older is index+1, newer is index-1.
    boolean hasOlder = index >= 0 && index + 1 < chapters.size();
    boolean hasNewer = index > 0;
    prevChapterBtn.setAlpha(hasOlder ? 1f : 0.35f);
    nextChapterBtn.setAlpha(hasNewer ? 1f : 0.35f);
    prevChapterBtn.setOnClickListener(hasOlder ? v -> stepChapter(1) : null);
    nextChapterBtn.setOnClickListener(hasNewer ? v -> stepChapter(-1) : null);
  }

  private void stepChapter(int dir) {
    int index = -1;
    for (int i = 0; i < chapters.size(); i++) {
      if (chapterId.equals(chapters.get(i).optString("id", ""))) { index = i; break; }
    }
    if (index < 0) return;
    int target = index + dir;
    if (target < 0 || target >= chapters.size()) { app.toast(dir > 0 ? "This is the first chapter." : "This is the latest chapter."); return; }
    String id = chapters.get(target).optString("id", "");
    app.openReader(id, 1);
  }

  private void openManga() {
    if (!mangaId.isEmpty()) app.openManga(mangaId);
    else app.openMangaList();
  }

  private void applyMode() {
    if ("continuous".equals(mode)) {
      pagedScroll.setVisibility(View.GONE);
      continuous.setVisibility(View.VISIBLE);
      continuousAdapter.notifyDataSetChanged();
      continuous.post(() -> {
        if (continuous.getLayoutManager() instanceof LinearLayoutManager)
          ((LinearLayoutManager) continuous.getLayoutManager()).scrollToPositionWithOffset(page - 1, 0);
      });
    } else {
      continuous.setVisibility(View.GONE);
      pagedScroll.setVisibility(View.VISIBLE);
      applyFit();
      loadPaged();
    }
    paintPageBar();
  }

  private void applyFit() {
    if ("screen".equals(fit)) {
      pagedImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
      int available = stage == null ? 600 : Math.max(240, stage.getHeight());
      pagedImage.setMaxHeight(available > 0 ? available : 600);
    } else {
      pagedImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
      pagedImage.setMaxHeight(100000);
    }
    pagedImage.requestLayout();
  }

  private String pageUrl(int n) {
    return app.abs(pageBase + n);
  }

  private void loadPaged() {
    if (pagedImage == null || pageBase.isEmpty()) return;
    Img.load(pagedImage, pageUrl(page), screenWidth);
    pagedScroll.scrollTo(0, 0);
    paintPageBar();
    saveProgress();
    if (page > 1) Img.prefetch(pageUrl(page - 1));
    if (page < total) Img.prefetch(pageUrl(page + 1));
  }

  private void showPage(int target, boolean scroll) {
    int next = Math.max(1, Math.min(total, target));
    if (next == page && "paged".equals(mode)) return;
    page = next;
    if ("paged".equals(mode)) loadPaged();
    else if (continuous.getLayoutManager() instanceof LinearLayoutManager) {
      ((LinearLayoutManager) continuous.getLayoutManager()).scrollToPositionWithOffset(page - 1, 0);
      paintPageBar();
      saveProgress();
    }
  }

  private void paintPageBar() {
    if (pageSelect == null) return;
    pageSelect.setText("Page " + page + " of " + total);
    percentView.setText(Math.round(page * 100f / Math.max(1, total)) + "%");
    prevPageBtn.setAlpha(page <= 1 ? 0.35f : 1f);
    nextPageBtn.setAlpha(page >= total ? 0.35f : 1f);
    if (root != null) {
      ViewGroup.LayoutParams lp = pagedImage.getLayoutParams();
      // Recompute max height when the stage size changes.
      if ("paged".equals(mode) && "screen".equals(fit) && stage != null && stage.getHeight() > 0) {
        pagedImage.setMaxHeight(stage.getHeight());
      }
    }
  }

  private void choosePage() {
    List<String> opts = new ArrayList<>();
    for (int i = 1; i <= total; i++) opts.add("Page " + i + " of " + total);
    app.choose("Page", opts, page - 1, i -> showPage(i + 1, false));
  }

  private void saveProgress() {
    if (mangaId == null || mangaId.isEmpty() || chapter == null) return;
    app.store.saveMangaPage(mangaId, mangaTitle, cover, chapter, page, total);
  }

  @Override public void onLeave() { alive = false; saveProgress(); }

  @Override public void onShown() { alive = true; }

  @Override public boolean onBack() { return false; }

  private final class ContinuousAdapter extends RecyclerView.Adapter<ContinuousAdapter.Holder> {
    final class Holder extends RecyclerView.ViewHolder {
      final ImageView image;
      Holder(FrameLayout item) {
        super(item);
        image = (ImageView) ((FrameLayout) item).getChildAt(0);
      }
    }
    @NonNull @Override public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
      Context c = app.activity;
      FrameLayout item = new FrameLayout(c);
      item.setLayoutParams(new RecyclerView.LayoutParams(-1, -2));
      ImageView image = new ImageView(c);
      image.setAdjustViewBounds(true);
      image.setScaleType(ImageView.ScaleType.FIT_CENTER);
      image.setBackgroundColor(Theme.BG);
      item.addView(image, new FrameLayout.LayoutParams(-1, -2));
      return new Holder(item);
    }
    @Override public void onBindViewHolder(@NonNull Holder h, int position) {
      if (pageBase.isEmpty()) return;
      Img.load(h.image, pageUrl(position + 1), screenWidth);
    }
    @Override public int getItemCount() { return total; }
  }
}
