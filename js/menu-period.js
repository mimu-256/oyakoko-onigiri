/**
 * 期間限定メニューの共通設定（配達ページ用）
 * from   : この日以降の配達のみ受け付ける（それ以前の日付は選べない）
 * until  : この日までの配達のみ受け付ける。過ぎたらメニューから自動で外れる
 * notice : 日付は絞らず、この日以降のお届けという案内だけをカードに出す
 * ※ 予約ページ（reserve.js）は商品定義の availableFrom / availableUntil で同じ設定をしている
 */
window.MenuPeriod = (function () {
  var PERIODS = {
    // 配達は注文の2日後以降のお届けなので、11/30までのお届けは 11/28 が最終の注文日
    m001: { name: "イカ明太おにぎり", until: "2026-11-28" },
    // notice: メニューに案内を出すだけ（配達は2日後以降のため、日付は絞らない）
    m022: { name: "チャーシューマヨ", notice: "2026-12-01" },
  };

  function pad2(n) {
    return ("0" + n).slice(-2);
  }

  function todayStr() {
    var t = new Date();
    return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate());
  }

  function isPeriodItem(id) {
    return !!PERIODS[id];
  }

  /** 販売期間（until）を過ぎている */
  function isExpired(id) {
    var p = PERIODS[id];
    return !!(p && p.until && todayStr() > p.until);
  }

  /** ids（数量が1以上の商品ID）から、配達できる期間を求める */
  function limitsForIds(ids) {
    var from = "";
    var until = "";
    ids.forEach(function (id) {
      var p = PERIODS[id];
      if (!p) return;
      if (p.from && p.from > from) from = p.from;
      if (p.until && (!until || p.until < until)) until = p.until;
    });
    return { from: from, until: until };
  }

  /** 期間の合わない商品が同じカートに入っている */
  function hasConflict(ids) {
    var lim = limitsForIds(ids);
    return !!(lim.from && lim.until && lim.from > lim.until);
  }

  function dateLabel(str) {
    var p = str.split("-");
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return (
      d.getMonth() + 1 + "月" + d.getDate() + "日（" + "日月火水木金土".charAt(d.getDay()) + "）"
    );
  }

  /** 販売開始日がまだ先なら、その日付の案内文を返す */
  function upcomingNote(id) {
    var p = PERIODS[id];
    var from = p && (p.notice || p.from);
    if (!from || from <= todayStr()) return "";
    return dateLabel(from) + "以降の\nお届けでご予約いただけます。";
  }

  /** カート内の期間限定品についての配達日の案内（names: 商品名の配列は呼び出し側で渡す） */
  function limitsText(ids, nameOf) {
    var lines = [];
    var fromNames = [];
    var untilNames = [];
    ids.forEach(function (id) {
      var p = PERIODS[id];
      if (!p) return;
      if (p.from) fromNames.push(nameOf(id));
      if (p.until) untilNames.push(nameOf(id));
    });
    var lim = limitsForIds(ids);
    if (lim.from) {
      lines.push(fromNames.join("、") + "を含むご注文は、" + dateLabel(lim.from) + "以降のお届けです。");
    }
    if (lim.until) {
      lines.push(untilNames.join("、") + "を含むご注文は、" + dateLabel(lim.until) + "までのお届けです。");
    }
    return lines.join("\n");
  }

  function conflictText(ids, nameOf) {
    var fromNames = [];
    var untilNames = [];
    ids.forEach(function (id) {
      var p = PERIODS[id];
      if (!p) return;
      if (p.from) fromNames.push(nameOf(id));
      if (p.until) untilNames.push(nameOf(id));
    });
    return (
      untilNames.join("、") +
      "と" +
      fromNames.join("、") +
      "は、お届けできる時期が異なるため同時にご予約できません。どちらかをカートから外してください。"
    );
  }

  function nameOfPeriodItem(id) {
    return PERIODS[id] && PERIODS[id].name ? PERIODS[id].name : id;
  }

  return {
    nameOf: nameOfPeriodItem,
    PERIODS: PERIODS,
    todayStr: todayStr,
    isPeriodItem: isPeriodItem,
    isExpired: isExpired,
    limitsForIds: limitsForIds,
    hasConflict: hasConflict,
    upcomingNote: upcomingNote,
    limitsText: limitsText,
    conflictText: conflictText,
  };
})();
