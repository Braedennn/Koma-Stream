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
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Manga catalogue with continue-reading rail, search, sort and a recycled poster grid. */
public final class MangaScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private final String route;
  private String search = "", sort = "";
  private final ArrayList<JSONObject> items = new ArrayList<>();
  private int page = 1;
  private boolean hasNext = false, loading = false, alive = true;
  private int reqSeq = 0;
  private int cardWidthDp = 170;
  private EditText searchInput;
  private TextView sortChipLabel, totalView, heading;
  private RecyclerView recycler;
  private MangaGridAdapter adapter;
  private LinearLayout continueHolder, continueSection;
  private android.widget.HorizontalScrollView continueScroll;
  private LinearLayout emptyBox;
  private boolean focusSearch = false;

  public MangaScreen(PhoneApp app, String route) {
    this.app = app;
    this.route = route;
    android.net.Uri uri = android.net.Uri.parse(route);
    search = uri.getQueryParameter("search") == null ? "" : uri.getQueryParameter("search");
    sort = uri.getQueryParameter("sort") == null ? "" : uri.getQueryParameter("sort");
    focusSearch = "1".equals(uri.getQueryParameter("focus"));
  }

  @Override public View build() {
    Context c = app.activity;
    int screenDp = Math.round(c.getResources().getDisplayMetrics().widthPixels / c.getResources().getDisplayMetrics().density);
    cardWidthDp = (screenDp - 32 - 12) / 2;
    LinearLayout pageRoot = new LinearLayout(c);
    pageRoot.setOrientation(LinearLayout.VERTICAL);
    pageRoot.setBackgroundColor(Theme.BG);

    LinearLayout top = new LinearLayout(c);
    top.setOrientation(LinearLayout.VERTICAL);
    top.setPadding(Theme.dp(c, 16), Theme.dp(c, 22), Theme.dp(c, 16), Theme.dp(c, 6));
    heading = Theme.bold(c, search.isEmpty() ? "Manga" : "Manga results for \"" + search + "\"", 25f, Theme.TEXT);
    top.addView(heading);
    TextView sub = Theme.medium(c, "Browse and read manga, with your reading progress kept on this device.", 12.5f, Theme.TEXT2);
    sub.setPadding(0, Theme.dp(c, 8), 0, Theme.dp(c, 14));
    top.addView(sub);

    LinearLayout searchBox = Theme.row(c);
    searchBox.setBackground(Theme.roundStroke(Theme.BG1, 12, Theme.LINE, 1, c));
    searchBox.setPadding(Theme.dp(c, 12), 0, Theme.dp(c, 8), 0);
    searchBox.setLayoutParams(new LinearLayout.LayoutParams(-1, Theme.dp(c, 42)));
    searchBox.addView(Theme.iconNoLp(c, R.drawable.ic_k_search, 15, Theme.TEXT2));
    searchInput = new EditText(c);
    searchInput.setBackground(null);
    searchInput.setHint("Search manga");
    searchInput.setHintTextColor(Theme.TEXT2);
    searchInput.setTextColor(Theme.TEXT);
    searchInput.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 13.5f);
    searchInput.setSingleLine(true);
    searchInput.setInputType(InputType.TYPE_CLASS_TEXT);
    searchInput.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
    searchInput.setText(search);
    searchInput.setPadding(Theme.dp(c, 8), 0, Theme.dp(c, 8), 0);
    searchBox.addView(searchInput, new LinearLayout.LayoutParams(0, -1, 1f));
    top.addView(searchBox);

    LinearLayout sortRow = Theme.row(c);
    sortRow.setBackground(Theme.roundStroke(Theme.BG1, 10, Theme.LINE, 1, c));
    sortRow.setPadding(Theme.dp(c, 12), 0, Theme.dp(c, 10), 0);
    LinearLayout.LayoutParams srlp = new LinearLayout.LayoutParams(-1, Theme.dp(c, 40));
    srlp.setMargins(0, Theme.dp(c, 8), 0, 0);
    sortRow.addView(Theme.medium(c, "Sort ", 12f, Theme.TEXT2));
    sortChipLabel = Theme.bold(c, sortLabel(), 12.5f, Theme.TEXT);
    Theme.single(sortChipLabel);
    sortChipLabel.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
    sortRow.addView(sortChipLabel);
    sortRow.addView(Theme.iconNoLp(c, R.drawable.ic_k_down, 13, Theme.TEXT2));
    sortRow.setOnClickListener(v -> pickSort());
    top.addView(sortRow, srlp);

    totalView = Theme.medium(c, "", 12.5f, Theme.TEXT2);
    totalView.setPadding(0, Theme.dp(c, 12), 0, Theme.dp(c, 2));
    top.addView(totalView);
    pageRoot.addView(top, new LinearLayout.LayoutParams(-1, -2));

    // Continue reading rail (hidden while searching or when nothing is saved).
    continueSection = new LinearLayout(c);
    continueSection.setOrientation(LinearLayout.VERTICAL);
    TextView contHead = Theme.bold(c, "Continue reading", 16f, Theme.TEXT);
    contHead.setPadding(Theme.dp(c, 16), Theme.dp(c, 14), Theme.dp(c, 16), 0);
    continueSection.addView(contHead);
    continueScroll = new android.widget.HorizontalScrollView(c);
    continueScroll.setHorizontalScrollBarEnabled(false);
    continueScroll.setClipToPadding(false);
    continueScroll.setPadding(Theme.dp(c, 16), Theme.dp(c, 8), Theme.dp(c, 16), 0);
    continueHolder = Theme.row(c);
    continueScroll.addView(continueHolder, new android.widget.HorizontalScrollView.LayoutParams(-2, -2));
    continueSection.addView(continueScroll, new LinearLayout.LayoutParams(-1, -2));
    pageRoot.addView(continueSection, new LinearLayout.LayoutParams(-1, -2));
    paintContinue();

    recycler = new RecyclerView(c);
    recycler.setLayoutManager(new GridLayoutManager(c, 2));
    recycler.setHasFixedSize(true);
    recycler.setClipToPadding(false);
    recycler.setPadding(Theme.dp(c, 16), Theme.dp(c, 8), Theme.dp(c, 16), Theme.dp(c, 30) + app.bottomInset);
    recycler.setVerticalScrollBarEnabled(false);
    adapter = new MangaGridAdapter();
    recycler.setAdapter(adapter);
    recycler.addOnScrollListener(new RecyclerView.OnScrollListener() {
      @Override public void onScrolled(@NonNull RecyclerView rv, int dx, int dy) {
        if (dy <= 0 || loading || !hasNext) return;
        GridLayoutManager lm = (GridLayoutManager) rv.getLayoutManager();
        if (lm != null && lm.findLastVisibleItemPosition() >= items.size() - 5) loadNext();
      }
    });
    pageRoot.addView(recycler, new LinearLayout.LayoutParams(-1, 0, 1f));

    emptyBox = new LinearLayout(c);
    emptyBox.setOrientation(LinearLayout.VERTICAL);
    emptyBox.setGravity(Gravity.CENTER);
    emptyBox.setPadding(0, Theme.dp(c, 40), 0, 0);
    emptyBox.setVisibility(View.GONE);
    pageRoot.addView(emptyBox, new LinearLayout.LayoutParams(-1, -2));

    searchInput.setOnEditorActionListener((v, actionId, event) -> { search = searchInput.getText().toString().trim(); reload(); return true; });
    searchInput.addTextChangedListener(new TextWatcher() {
      private final Runnable run = () -> { search = searchInput.getText().toString().trim(); reload(); };
      @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
      @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
      @Override public void afterTextChanged(Editable s) { searchInput.removeCallbacks(run); searchInput.postDelayed(run, 450); }
    });
    loadNext();
    if (focusSearch) {
      searchInput.requestFocus();
      searchInput.postDelayed(() -> {
        try {
          android.view.inputmethod.InputMethodManager imm = (android.view.inputmethod.InputMethodManager)
              c.getSystemService(Context.INPUT_METHOD_SERVICE);
          if (imm != null) imm.showSoftInput(searchInput, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT);
        } catch (Exception ignored) {}
      }, 250);
    }
    return pageRoot;
  }

  private String sortLabel() {
    switch (sort) {
      case "latest": return "Latest chapters";
      case "updated": return "Recently updated";
      case "title": return "Title A-Z";
      default: return "Most popular";
    }
  }

  private void pickSort() {
    List<String> opts = new ArrayList<>();
    opts.add("Most popular"); opts.add("Latest chapters"); opts.add("Recently updated"); opts.add("Title A-Z");
    String[] values = {"", "latest", "updated", "title"};
    int selected = 0;
    for (int i = 0; i < values.length; i++) if (values[i].equals(sort)) selected = i;
    app.choose("Sort", opts, selected, i -> { sort = values[i]; sortChipLabel.setText(sortLabel()); reload(); });
  }

  private void paintContinue() {
    Context c = app.activity;
    continueHolder.removeAllViews();
    JSONObject all = app.store.mangaProgressAll();
    List<JSONObject> entries = new ArrayList<>();
    java.util.Iterator<String> keys = all.keys();
    while (keys.hasNext()) {
      JSONObject p = all.optJSONObject(keys.next());
      if (p != null) entries.add(p);
    }
    entries.sort((a, b) -> Long.compare(b.optLong("at", 0), a.optLong("at", 0)));
    boolean hide = entries.isEmpty() || !search.isEmpty();
    if (continueSection != null) continueSection.setVisibility(hide ? View.GONE : View.VISIBLE);
    if (entries.isEmpty()) return;
    for (int i = 0; i < Math.min(12, entries.size()); i++) {
      final JSONObject p = entries.get(i);
      int w = 132;
      LinearLayout card = new LinearLayout(c);
      card.setOrientation(LinearLayout.VERTICAL);
      card.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, w), -2));
      FrameLayout poster = new FrameLayout(c);
      Theme.roundClip(poster, 12, c);
      poster.setBackground(Theme.round(Theme.BG1, 12, c));
      poster.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, w), Math.round(Theme.dpf(c, w) * 1.5f)));
      ImageView cover = new ImageView(c);
      cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
      Img.load(cover, app.abs(p.optString("cover", "")), Theme.dp(c, w));
      poster.addView(cover, new FrameLayout.LayoutParams(-1, -1));
      card.addView(poster);
      TextView title = Theme.bold(c, p.optString("title", ""), 12.5f, Theme.TEXT);
      Theme.maxLines(title, 2);
      title.setPadding(0, Theme.dp(c, 8), 0, 0);
      card.addView(title, new LinearLayout.LayoutParams(Theme.dp(c, w), -2));
      String chLabel = p.optString("chapter", "").isEmpty() ? "Oneshot" : "Chapter " + p.optString("chapter");
      TextView meta = Theme.medium(c, chLabel + " · Page " + p.optInt("page", 1)
          + (p.optInt("pages", 0) > 0 ? " of " + p.optInt("pages") : ""), 11f, Theme.TEXT2);
      Theme.single(meta);
      meta.setPadding(0, Theme.dp(c, 3), 0, 0);
      card.addView(meta, new LinearLayout.LayoutParams(Theme.dp(c, w), -2));
      card.setOnClickListener(v -> app.openReader(p.optString("chapterId", ""), p.optInt("page", 1)));
      continueHolder.addView(card);
      if (i < Math.min(12, entries.size()) - 1) app.addRailGap(continueHolder, 12);
    }
    // Header text at the start would need a column; keep the rail clean like the grid.
  }

  @Override public void onLeave() { alive = false; }

  @Override public void onShown() {
    alive = true;
    paintContinue();
  }

  @Override public void onInsets() {
    if (recycler != null) recycler.setPadding(Theme.dp(app.activity, 16), Theme.dp(app.activity, 8),
        Theme.dp(app.activity, 16), Theme.dp(app.activity, 30) + app.bottomInset);
  }

  private void reload() {
    paintContinue();
    heading.setText(search.isEmpty() ? "Manga" : "Manga results for \"" + search + "\"");
    page = 1; hasNext = false; loading = false; items.clear(); adapter.notifyDataSetChanged();
    if (emptyBox != null) emptyBox.setVisibility(View.GONE);
    loadNext();
  }

  private void loadNext() {
    if (loading) return;
    loading = true;
    final int seq = ++reqSeq;
    final int wantedPage = page;
    StringBuilder sb = new StringBuilder("/api/manga?page=" + wantedPage);
    if (!search.isEmpty()) sb.append("&search=").append(android.net.Uri.encode(search));
    if (!sort.isEmpty()) sb.append("&sort=").append(android.net.Uri.encode(sort));
    app.api.get(sb.toString(), new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive || seq != reqSeq) return;
        loading = false;
        if (!(value instanceof JSONObject)) return;
        JSONObject d = (JSONObject) value;
        List<JSONObject> added = Media.objects(d.optJSONArray("media"));
        items.addAll(added);
        adapter.notifyDataSetChanged();
        JSONObject info = d.optJSONObject("pageInfo");
        if (info != null) {
          int total = info.optInt("total", 0);
          if (total > 0) totalView.setText(String.format(java.util.Locale.US, "%,d", total) + " titles");
          hasNext = info.optBoolean("hasNextPage", false);
          page = info.optInt("next", 0) > 0 ? info.optInt("next") : wantedPage + 1;
        }
        if (wantedPage == 1 && added.isEmpty()) {
          emptyBox.removeAllViews();
          emptyBox.setVisibility(View.VISIBLE);
          TextView t = Theme.bold(c(), "No manga match", 16f, Theme.TEXT);
          emptyBox.addView(t);
          TextView p = Theme.medium(c(), "Try another title or a shorter search.", 13f, Theme.TEXT2);
          p.setPadding(0, Theme.dp(c(), 8), 0, 0);
          emptyBox.addView(p);
        }
      }
      @Override public void fail(String message) { if (alive && seq == reqSeq) loading = false; }
    });
  }

  private Context c() { return app.activity; }

  private final class MangaGridAdapter extends RecyclerView.Adapter<MangaGridAdapter.Holder> {
    final class Holder extends RecyclerView.ViewHolder {
      final Cards.MangaCard card;
      Holder(FrameLayout box, Cards.MangaCard card) { super(box); this.card = card; }
    }
    @NonNull @Override public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
      Context cc = c();
      FrameLayout box = new FrameLayout(cc);
      box.setLayoutParams(new RecyclerView.LayoutParams(-1, -2));
      Cards.MangaCard card = new Cards.MangaCard(app, cardWidthDp);
      box.addView(card, new FrameLayout.LayoutParams(Theme.dp(cc, cardWidthDp), -2));
      return new Holder(box, card);
    }
    @Override public void onBindViewHolder(@NonNull Holder h, int position) {
      h.card.bind(items.get(position));
      ViewGroup.LayoutParams lp = h.itemView.getLayoutParams();
      if (lp instanceof ViewGroup.MarginLayoutParams) ((ViewGroup.MarginLayoutParams) lp).bottomMargin = Theme.dp(c(), 22);
    }
    @Override public int getItemCount() { return items.size(); }
  }
}
