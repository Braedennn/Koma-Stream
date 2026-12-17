package com.koma.app.phone;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Read-only helpers over AniList/Koma JSON, matching the web ui.js formatters. */
public final class Media {
  private Media() {}

  public static JSONObject obj(JSONObject o, String key) {
    return o == null ? null : o.optJSONObject(key);
  }

  public static String str(JSONObject o, String key, String fallback) {
    if (o == null) return fallback;
    String v = o.optString(key, "");
    return v.isEmpty() || "null".equals(v) ? fallback : v;
  }

  public static String name(JSONObject a) {
    JSONObject t = obj(a, "title");
    if (t == null) return "";
    return str(t, "english", str(t, "romaji", str(t, "native", "")));
  }

  public static String romaji(JSONObject a) {
    JSONObject t = obj(a, "title");
    if (t == null) return "";
    return str(t, "romaji", "");
  }

  public static String nativeTitle(JSONObject a) {
    JSONObject t = obj(a, "title");
    return t == null ? "" : str(t, "native", "");
  }

  public static String cover(JSONObject a, String size) {
    JSONObject c = obj(a, "coverImage");
    if (c == null) return "";
    return str(c, size, str(c, "large", str(c, "medium", "")));
  }

  public static String big(JSONObject a) {
    return cover(a, "extraLarge");
  }

  public static String poster(JSONObject a) {
    return cover(a, "large");
  }

  public static String banner(JSONObject a) {
    String b = str(a, "bannerImage", "");
    return b.isEmpty() ? big(a) : b;
  }

  public static double scoreValue(JSONObject a) {
    double avg = a == null ? 0 : a.optDouble("averageScore", 0);
    return avg > 0 ? avg / 10.0 : 0;
  }

  public static String score(JSONObject a) {
    double s = scoreValue(a);
    return s > 0 ? String.format(Locale.US, "%.1f", s) : "";
  }

  public static String pretty(String s) {
    if (s == null || s.isEmpty()) return "";
    switch (s) {
      case "TV": case "OVA": case "ONA": return s;
      case "TV_SHORT": return "TV Short";
      default:
        String low = s.replace('_', ' ').toLowerCase(Locale.US);
        return low.isEmpty() ? "" : Character.toUpperCase(low.charAt(0)) + low.substring(1);
    }
  }

  public static String eps(JSONObject a) {
    int n = a == null ? 0 : a.optInt("episodes", 0);
    return n > 0 ? n + (n == 1 ? " ep" : " eps") : "";
  }

  public static int airedCount(JSONObject a) {
    if (a == null) return 0;
    JSONObject next = obj(a, "nextAiringEpisode");
    if (next != null) return Math.max(0, next.optInt("episode", 1) - 1);
    if ("NOT_YET_RELEASED".equals(a.optString("status"))) return 0;
    return a.optInt("episodes", 0);
  }

  public static String studio(JSONObject a) {
    JSONObject studios = obj(a, "studios");
    JSONArray nodes = studios == null ? null : studios.optJSONArray("nodes");
    if (nodes == null || nodes.length() == 0) return "";
    return nodes.optJSONObject(0) == null ? "" : nodes.optJSONObject(0).optString("name", "");
  }

  public static String plain(String html) {
    if (html == null) return "";
    String s = html.replaceAll("(?i)<br\\s*/?>", "\n").replaceAll("<[^>]+>", "");
    s = s.replace("&amp;", "&").replace("&quot;", "\"")
        .replace("&#039;", "'").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">")
        .replace("&mdash;", "—").replace("&ndash;", "–").replace("&nbsp;", " ");
    return s.replaceAll("\\n{3,}", "\n\n").trim();
  }

  public static String monthName(int m) {
    String[] names = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
    return m >= 1 && m <= 12 ? names[m - 1] : "";
  }

  public static String seasonLabel(String season, int year) {
    if (season == null || season.isEmpty()) return "";
    return pretty(season) + (year > 0 ? " " + year : "");
  }

  public static String cap(String s) {
    if (s == null || s.isEmpty()) return "";
    String low = s.toLowerCase(Locale.US);
    return Character.toUpperCase(low.charAt(0)) + low.substring(1);
  }

  public static String when(long epochSeconds) {
    Date d = new Date(epochSeconds * 1000L);
    boolean future = epochSeconds * 1000L > System.currentTimeMillis();
    return new SimpleDateFormat(future ? "EEE, MMM d, h:mm a" : "yyyy, MMM d", Locale.getDefault()).format(d);
  }

  public static String relTime(long epochSeconds) {
    long mins = Math.round((epochSeconds * 1000L - System.currentTimeMillis()) / 60000.0);
    if (mins <= 0) return "Aired";
    if (mins < 60) return "In " + mins + "m";
    if (mins < 1440) return "In " + (mins / 60) + "h " + (mins % 60) + "m";
    long d = Math.round(mins / 1440.0);
    return "In " + d + (d == 1 ? " day" : " days");
  }

  public static List<String> genres(JSONObject a) {
    List<String> out = new ArrayList<>();
    JSONArray arr = a == null ? null : a.optJSONArray("genres");
    if (arr != null) for (int i = 0; i < arr.length(); i++) out.add(arr.optString(i));
    return out;
  }

  public static List<JSONObject> objects(JSONArray arr) {
    List<JSONObject> out = new ArrayList<>();
    if (arr != null) for (int i = 0; i < arr.length(); i++) {
      JSONObject o = arr.optJSONObject(i);
      if (o != null) out.add(o);
    }
    return out;
  }

  /** The audio counts the cards show (sub/dub availability), from /api/audio. */
  public static final class Audio {
    public final int sub, dub;
    public Audio(int sub, int dub) { this.sub = sub; this.dub = dub; }
    public static Audio from(JSONObject counts, int id) {
      JSONObject o = counts == null ? null : counts.optJSONObject(String.valueOf(id));
      if (o == null) return new Audio(0, 0);
      return new Audio(o.optInt("sub", 0), o.optInt("dub", 0));
    }
  }
}
