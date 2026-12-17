package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.graphics.Typeface;
import android.net.Uri;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Browse anime: search, filters, and a recycled two-column poster grid. */
public final class BrowseScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private final String route;
  private String search = "", genre = "", tag = "", lang = "", year = "", season = "", format = "", status = "", sort = "";
  private JSONArray genresArr = new JSONArray();
  private JSONArray tagsArr = new JSONArray();
  private final ArrayList<JSONObject> items = new ArrayList<>();
  private JSONObject audioCounts = new JSONObject();
  private int page = 1;
  private boolean hasNext = false, loading = false;
  private int reqSeq = 0;
  private boolean alive = true;
  private int cardWidthDp = 170;

  private TextView heading;
  private EditText searchInput;
  private final LinearLayout[] chipViews = new LinearLayout[8];
  private TextView totalView;
  private RecyclerView recycler;
  private GridAdapter adapter;
  private LinearLayout emptyBox;
  private android.widget.ProgressBar bottomSpinner;
  private final String[] labels = {"Genre", "Tags", "Language", "Year", "Season", "Format", "Status", "Sort"};
  private final String[] keys = {"genre", "tag", "lang", "year", "season", "format", "status", "sort"};
  private boolean focusSearch = false;

  public BrowseScreen(PhoneApp app, String route) {
    this.app = app;
    this.route = route;
    Uri uri = Uri.parse(route);
    focusSearch = "1".equals(uri.getQueryParameter("focus"));
    search = str(uri, "search");
    genre = str(uri, "genre");
    tag = str(uri, "tag");
    lang = str(uri, "lang");
    year = str(uri, "year");
    season = str(uri, "season");
    format = str(uri, "format");
    status = str(uri, "status");
    sort = str(uri, "sort");
    if (search.isEmpty() && "TRENDING_DESC".equals(sort)) focusSearch = false;
  }

  private static String str(Uri uri, String key) {
    String v = uri.getQueryParameter(key);
    return v == null ? "" : v;
  }

  @Override public View build() {
    Context c = app.activity;
    int screenDp = Math.round(c.getResources().getDisplayMetrics().widthPixels / c.getResources().getDisplayMetrics().density);
    cardWidthDp = (screenDp - 32 - 12) / 2;

    LinearLayout page = new LinearLayout(c);
    page.setOrientation(LinearLayout.VERTICAL);
    page.setBackgroundColor(Theme.BG);
    page.setFitsSystemWindows(false);

    // Fixed top area: heading, search and filters.
    LinearLayout top = new LinearLayout(c);
    top.setOrientation(LinearLayout.VERTICAL);
    top.setPadding(Theme.dp(c, 16), Theme.dp(c, 22), Theme.dp(c, 16), Theme.dp(c, 8));
    heading = Theme.bold(c, headingText(), 25f, Theme.TEXT);
    top.addView(heading);
    TextView sub = Theme.medium(c, "Filter by genre, tags, season, format and more. Results load as you scroll.", 12.5f, Theme.TEXT2);
    sub.setPadding(0, Theme.dp(c, 8), 0, Theme.dp(c, 14));
    top.addView(sub);

    LinearLayout searchBox = Theme.row(c);
    searchBox.setBackground(Theme.roundStroke(Theme.BG1, 12, Theme.LINE, 1, c));
    searchBox.setPadding(Theme.dp(c, 12), 0, Theme.dp(c, 8), 0);
    searchBox.setLayoutParams(new LinearLayout.LayoutParams(-1, Theme.dp(c, 42)));
    searchBox.addView(Theme.iconNoLp(c, R.drawable.ic_k_search, 15, Theme.TEXT2));
    searchInput = new EditText(c);
    searchInput.setBackground(null);
    searchInput.setHint("Search titles");
    searchInput.setHintTextColor(Theme.TEXT2);
    searchInput.setTextColor(Theme.TEXT);
    searchInput.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 13.5f);
    searchInput.setTypeface(Typeface.create("sans-serif", Typeface.NORMAL));
    searchInput.setSingleLine(true);
    searchInput.setInputType(InputType.TYPE_CLASS_TEXT);
    searchInput.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
    searchInput.setText(search);
    searchInput.setPadding(Theme.dp(c, 8), 0, Theme.dp(c, 8), 0);
    searchBox.addView(searchInput, new LinearLayout.LayoutParams(0, -1, 1f));
    top.addView(searchBox);

    // Filter selects in two columns.
    LinearLayout filters = new LinearLayout(c);
    filters.setOrientation(LinearLayout.VERTICAL);
    LinearLayout.LayoutParams flp = new LinearLayout.LayoutParams(-1, -2);
    flp.setMargins(0, Theme.dp(c, 10), 0, 0);
    top.addView(filters, flp);
    for (int r = 0; r < 4; r++) {
      LinearLayout row = Theme.row(c);
      LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(-1, -2);
      if (r > 0) rlp.setMargins(0, Theme.dp(c, 8), 0, 0);
      for (int col = 0; col < 2; col++) {
        int idx = r * 2 + col;
        LinearLayout chip = buildChip(idx);
        chipViews[idx] = chip;
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0, Theme.dp(c, 38), 1f);
        if (col == 0) clp.setMargins(0, 0, Theme.dp(c, 4), 0); else clp.setMargins(Theme.dp(c, 4), 0, 0, 0);
        row.addView(chip, clp);
      }
      filters.addView(row, rlp);
    }

    totalView = Theme.medium(c, "", 12.5f, Theme.TEXT2);
    totalView.setPadding(0, Theme.dp(c, 12), 0, Theme.dp(c, 2));
    top.addView(totalView);
    page.addView(top, new LinearLayout.LayoutParams(-1, -2));

    // Recycled grid.
    recycler = new RecyclerView(c);
    recycler.setLayoutManager(new GridLayoutManager(c, 2));
    recycler.setHasFixedSize(true);
    recycler.setClipToPadding(false);
    recycler.setPadding(Theme.dp(c, 16), Theme.dp(c, 4), Theme.dp(c, 16), Theme.dp(c, 30) + app.bottomInset);
    recycler.setVerticalScrollBarEnabled(false);
    adapter = new GridAdapter();
    recycler.setAdapter(adapter);
    recycler.addOnScrollListener(new RecyclerView.OnScrollListener() {
      @Override public void onScrolled(@NonNull RecyclerView rv, int dx, int dy) {
        if (dy <= 0 || loading || !hasNext) return;
        GridLayoutManager lm = (GridLayoutManager) rv.getLayoutManager();
        if (lm != null && lm.findLastVisibleItemPosition() >= items.size() - 5) loadNext();
      }
    });
    page.addView(recycler, new LinearLayout.LayoutParams(-1, 0, 1f));

    emptyBox = new LinearLayout(c);
    emptyBox.setOrientation(LinearLayout.VERTICAL);
    emptyBox.setGravity(Gravity.CENTER);
    emptyBox.setPadding(0, Theme.dp(c, 40), 0, 0);
    emptyBox.setVisibility(View.GONE);
    page.addView(emptyBox, new LinearLayout.LayoutParams(-1, -2));

    bottomSpinner = new android.widget.ProgressBar(c);
    bottomSpinner.setVisibility(View.GONE);

    searchInput.setOnEditorActionListener((v, actionId, event) -> {
      search = searchInput.getText().toString().trim();
      reload();
      return true;
    });
    searchInput.addTextChangedListener(new TextWatcher() {
      private final Runnable run = () -> {
        search = searchInput.getText().toString().trim();
        reload();
      };
      @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
      @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
      @Override public void afterTextChanged(Editable s) {
        searchInput.removeCallbacks(run);
        searchInput.postDelayed(run, 450);
      }
    });

    loadFilters();
    reload();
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
    return page;
  }

  @Override public void onLeave() { alive = false; }

  @Override public void onInsets() {
    if (recycler != null) recycler.setPadding(Theme.dp(app.activity, 16), Theme.dp(app.activity, 4),
        Theme.dp(app.activity, 16), Theme.dp(app.activity, 30) + app.bottomInset);
  }

  private LinearLayout buildChip(int idx) {
    Context c = app.activity;
    LinearLayout chip = Theme.row(c);
    chip.setBackground(Theme.roundStroke(Theme.BG1, 10, Theme.LINE, 1, c));
    chip.setPadding(Theme.dp(c, 10), 0, Theme.dp(c, 8), 0);
    TextView lbl = Theme.medium(c, labels[idx] + " ", 11.5f, Theme.TEXT2);
    TextView val = Theme.bold(c, valueLabel(idx), 12f, Theme.TEXT);
    Theme.single(val);
    val.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
    chip.addView(lbl);
    chip.addView(val);
    chip.addView(Theme.iconNoLp(c, R.drawable.ic_k_down, 13, Theme.TEXT2));
    final int i = idx;
    chip.setOnClickListener(v -> pickFilter(i));
    return chip;
  }

  private String headingText() {
    if (!search.isEmpty()) return "Results for \"" + search + "\"";
    if (!genre.isEmpty()) return genre + " anime";
    if (!tag.isEmpty()) return tag + " anime";
    if (!season.isEmpty() && !year.isEmpty()) return Media.pretty(season) + " " + year;
    if ("TRENDING_DESC".equals(sort)) return "Trending";
    if ("SCORE_DESC".equals(sort)) return "Top rated";
    return "Browse anime";
  }

  private String valueLabel(int idx) {
    switch (idx) {
      case 0: return genre.isEmpty() ? "Any" : genre;
      case 1: return tag.isEmpty() ? "Any tags" : tag;
      case 2: return lang.isEmpty() ? "Any" : ("dub".equals(lang) ? "Dubbed" : "Subbed");
      case 3: return year.isEmpty() ? "Any" : year;
      case 4: return season.isEmpty() ? "Any" : Media.pretty(season);
      case 5: return format.isEmpty() ? "Any" : Media.pretty(format);
      case 6: return status.isEmpty() ? "Any" : statusLabel(status);
      case 7:
        if (sort.isEmpty()) return "Most popular";
        if ("TRENDING_DESC".equals(sort)) return "Trending";
        if ("SCORE_DESC".equals(sort)) return "Highest rated";
        if ("START_DATE_DESC".equals(sort)) return "Newest";
        if ("FAVOURITES_DESC".equals(sort)) return "Most favourited";
        if ("TITLE_ROMAJI".equals(sort)) return "Title A-Z";
        return sort;
    }
    return "";
  }

  private static String statusLabel(String s) {
    switch (s) {
      case "RELEASING": return "Airing";
      case "FINISHED": return "Finished";
      case "NOT_YET_RELEASED": return "Not yet released";
      case "HIATUS": return "Hiatus";
      case "CANCELLED": return "Cancelled";
      default: return Media.pretty(s);
    }
  }

  private void refreshChip(int idx) {
    LinearLayout chip = chipViews[idx];
    if (chip == null) return;
    TextView val = (TextView) chip.getChildAt(1);
    val.setText(valueLabel(idx));
    if (heading != null) heading.setText(headingText());
  }

  private void reload() {
    if (heading != null) heading.setText(headingText());
    page = 1;
    hasNext = false;
    loading = false;
    items.clear();
    adapter.notifyDataSetChanged();
    if (emptyBox != null) emptyBox.setVisibility(View.GONE);
    loadFilters();
    loadNext();
  }

  private void loadFilters() {
    app.api.get("/api/genres", new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONArray arr = ((JSONObject) value).optJSONArray("genres");
          if (arr != null) genresArr = arr;
        }
      }
      @Override public void fail(String message) {}
    });
    app.api.get("/api/tags", new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONArray arr = ((JSONObject) value).optJSONArray("tags");
          if (arr != null) tagsArr = arr;
        }
      }
      @Override public void fail(String message) {}
    });
  }

  private void pickFilter(int idx) {
    final List<String> opts = new ArrayList<>();
    final List<String> values = new ArrayList<>();
    switch (idx) {
      case 0:
        opts.add("Any"); values.add("");
        for (int i = 0; i < genresArr.length(); i++) { String g = genresArr.optString(i); opts.add(g); values.add(g); }
        break;
      case 1:
        opts.add("Any tags"); values.add("");
        for (int i = 0; i < tagsArr.length(); i++) { String t = tagsArr.optString(i); opts.add(t); values.add(t); }
        break;
      case 2:
        opts.add("Any"); values.add(""); opts.add("Subbed"); values.add("sub"); opts.add("Dubbed"); values.add("dub");
        break;
      case 3: {
        opts.add("Any"); values.add("");
        int y = java.util.Calendar.getInstance().get(java.util.Calendar.YEAR) + 1;
        for (int i = y; i >= 1960; i--) { opts.add(String.valueOf(i)); values.add(String.valueOf(i)); }
        break;
      }
      case 4:
        opts.add("Any"); values.add("");
        for (String s : new String[]{"WINTER", "SPRING", "SUMMER", "FALL"}) { opts.add(Media.pretty(s)); values.add(s); }
        break;
      case 5:
        opts.add("Any"); values.add("");
        for (String s : new String[]{"TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA", "MUSIC"}) { opts.add(Media.pretty(s)); values.add(s); }
        break;
      case 6:
        opts.add("Any"); values.add("");
        for (String s : new String[]{"RELEASING", "FINISHED", "NOT_YET_RELEASED", "HIATUS", "CANCELLED"}) { opts.add(statusLabel(s)); values.add(s); }
        break;
      case 7:
        opts.add("Most popular"); values.add("");
        opts.add("Trending"); values.add("TRENDING_DESC");
        opts.add("Highest rated"); values.add("SCORE_DESC");
        opts.add("Newest"); values.add("START_DATE_DESC");
        opts.add("Most favourited"); values.add("FAVOURITES_DESC");
        opts.add("Title A-Z"); values.add("TITLE_ROMAJI");
        break;
    }
    String current = currentValue(idx);
    int selected = Math.max(0, values.indexOf(current));
    app.choose(labels[idx], opts, selected, i -> {
      setValue(idx, values.get(i));
      refreshChip(idx);
      page = 1; hasNext = false; loading = false; items.clear(); adapter.notifyDataSetChanged();
      if (emptyBox != null) emptyBox.setVisibility(View.GONE);
      loadNext();
    });
  }

  private String currentValue(int idx) {
    switch (idx) {
      case 0: return genre; case 1: return tag; case 2: return lang; case 3: return year;
      case 4: return season; case 5: return format; case 6: return status; default: return sort;
    }
  }

  private void setValue(int idx, String value) {
    switch (idx) {
      case 0: genre = value; break; case 1: tag = value; break; case 2: lang = value; break; case 3: year = value; break;
      case 4: season = value; break; case 5: format = value; break; case 6: status = value; break; default: sort = value;
    }
  }

  private String queryString(int p) {
    StringBuilder sb = new StringBuilder();
    append(sb, "search", search); append(sb, "genre", genre); append(sb, "tag", tag); append(sb, "lang", lang);
    append(sb, "year", year); append(sb, "season", season); append(sb, "format", format); append(sb, "status", status);
    append(sb, "sort", sort); append(sb, "page", String.valueOf(p));
    return sb.toString();
  }

  private static void append(StringBuilder sb, String k, String v) {
    if (v == null || v.isEmpty()) return;
    if (sb.length() > 0) sb.append('&');
    sb.append(k).append('=').append(Uri.encode(v));
  }

  private void loadNext() {
    if (loading) return;
    loading = true;
    final int seq = ++reqSeq;
    final int wantedPage = page;
    final boolean reset = wantedPage == 1;
    if (reset) totalView.setText("");
    app.api.get("/api/browse?" + queryString(wantedPage), new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive || seq != reqSeq) return;
        if (!(value instanceof JSONObject)) { loading = false; return; }
        JSONObject d = (JSONObject) value;
        JSONArray media = d.optJSONArray("media");
        JSONObject info = d.optJSONObject("pageInfo");
        final List<JSONObject> added = Media.objects(media);
        final StringBuilder ids = new StringBuilder();
        for (JSONObject m : added) { if (ids.length() > 0) ids.append(','); ids.append(m.optInt("id")); }
        final boolean empty = reset && added.isEmpty();
        Runnable finish = () -> {
          if (!alive || seq != reqSeq) return;
          items.addAll(added);
          adapter.notifyDataSetChanged();
          int total = info == null ? 0 : info.optInt("total", 0);
          if (total > 0) totalView.setText(String.format(java.util.Locale.US, "%,d", total) + " titles");
          else if ("dub".equals(lang)) totalView.setText("English dub only");
          else if ("sub".equals(lang)) totalView.setText("Japanese subtitles");
          hasNext = info != null && info.optBoolean("hasNextPage", false);
          page = info != null && info.optInt("next", 0) > 0 ? info.optInt("next") : wantedPage + 1;
          loading = false;
          if (empty) showEmpty();
        };
        if (ids.length() == 0) { finish.run(); return; }
        app.api.get("/api/audio?ids=" + ids, new Api.Cb() {
          @Override public void ok(Object v) {
            if (v instanceof JSONObject) {
              JSONObject counts = ((JSONObject) v).optJSONObject("counts");
              if (counts != null) {
                try {
                  java.util.Iterator<String> it = counts.keys();
                  while (it.hasNext()) { String k = it.next(); audioCounts.put(k, counts.opt(k)); }
                } catch (Exception ignored) {}
              }
            }
            finish.run();
          }
          @Override public void fail(String message) { finish.run(); }
        });
      }
      @Override public void fail(String message) {
        if (!alive || seq != reqSeq) return;
        loading = false;
        if (reset) showEmpty();
      }
    });
  }

  private void showEmpty() {
    Context c = app.activity;
    emptyBox.removeAllViews();
    emptyBox.setVisibility(View.VISIBLE);
    Theme.FrameIcon bubble = new Theme.FrameIcon(c);
    bubble.setBackground(Theme.roundStroke(Theme.BG1, 16, Theme.LINE, 1, c));
    bubble.addView(Theme.iconNoLp(c, R.drawable.ic_k_search, 22, Theme.TEXT2),
        new android.widget.FrameLayout.LayoutParams(Theme.dp(c, 22), Theme.dp(c, 22), Gravity.CENTER));
    LinearLayout wrap = new LinearLayout(c);
    wrap.setGravity(Gravity.CENTER);
    wrap.addView(bubble, new LinearLayout.LayoutParams(Theme.dp(c, 56), Theme.dp(c, 56)));
    emptyBox.addView(wrap);
    TextView t = Theme.bold(c, "No anime match", 16f, Theme.TEXT);
    t.setGravity(Gravity.CENTER);
    t.setPadding(0, Theme.dp(c, 14), 0, 0);
    emptyBox.addView(t);
    TextView p = Theme.medium(c, "dub".equals(lang) ? "No dubbed titles here yet - try another filter."
        : "Try removing a filter or searching a shorter title.", 13f, Theme.TEXT2);
    p.setGravity(Gravity.CENTER);
    p.setPadding(Theme.dp(c, 28), Theme.dp(c, 8), Theme.dp(c, 28), 0);
    emptyBox.addView(p);
  }

  private final class GridAdapter extends RecyclerView.Adapter<GridAdapter.Holder> {
    final class Holder extends RecyclerView.ViewHolder {
      final FrameLayout box;
      final Cards.AnimeCard card;
      Holder(FrameLayout box, Cards.AnimeCard card) { super(box); this.box = box; this.card = card; }
    }

    @NonNull @Override public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
      Context c = app.activity;
      FrameLayout box = new FrameLayout(c);
      box.setLayoutParams(new RecyclerView.LayoutParams(-1, -2));
      Cards.AnimeCard card = new Cards.AnimeCard(app, cardWidthDp);
      FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(Theme.dp(c, cardWidthDp), -2);
      box.addView(card, lp);
      return new Holder(box, card);
    }

    @Override public void onBindViewHolder(@NonNull Holder h, int position) {
      JSONObject a = items.get(position);
      h.card.bind(a, Media.Audio.from(audioCounts, a.optInt("id")));
      ViewGroup.LayoutParams lp = h.itemView.getLayoutParams();
      int bottom = Theme.dp(app.activity, 22);
      if (lp instanceof ViewGroup.MarginLayoutParams) ((ViewGroup.MarginLayoutParams) lp).bottomMargin = bottom;
    }

    @Override public int getItemCount() { return items.size(); }
  }
}
