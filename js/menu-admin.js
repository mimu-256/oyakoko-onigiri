(function () {
  var statusEl = document.getElementById("admin-status");
  var listRoot = document.getElementById("admin-menu-list");
  var storeClosedRoot = document.getElementById("admin-store-closed");

  var localState = {};
  var storeClosed = false;
  var storeClosedDate = "";
  var saving = false;
  var savingStoreClosed = false;

  function setError(msg) {
    if (!statusEl) return;
    if (!msg) {
      statusEl.hidden = true;
      statusEl.textContent = "";
      return;
    }
    statusEl.hidden = false;
    statusEl.textContent = msg;
  }

  function getDb() {
    if (!window.MenuAvailability || !MenuAvailability.isConfigured()) return null;
    if (typeof firebase === "undefined") return null;
    if (!firebase.apps.length) {
      firebase.initializeApp(window.FIREBASE_CONFIG);
    }
    return firebase.firestore();
  }

  function renderStoreClosedPanel() {
    if (!storeClosedRoot) return;
    storeClosedRoot.innerHTML = "";
    var sec = document.createElement("section");
    sec.className =
      "menu-admin__store-closed" +
      (storeClosed ? " menu-admin__store-closed--on" : "");
    var h2 = document.createElement("h2");
    h2.className = "menu-admin__store-closed-title";
    h2.textContent = "本日の営業";
    sec.appendChild(h2);
    var label = document.createElement("label");
    label.className = "menu-admin__store-closed-label";
    var cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "menu-admin__store-closed-check";
    cb.checked = storeClosed;
    cb.setAttribute("aria-label", "本日営業終了");
    var text = document.createElement("span");
    text.className = "menu-admin__store-closed-name";
    text.textContent = "営業終了";
    var badge = document.createElement("span");
    badge.className = "menu-admin__store-closed-badge";
    badge.textContent = "ON";
    badge.hidden = !storeClosed;
    label.appendChild(cb);
    label.appendChild(text);
    label.appendChild(badge);
    sec.appendChild(label);
    storeClosedRoot.appendChild(sec);
  }

  function buildStockInput(id, displayName) {
    var today = MenuAvailability.getJstDateString();
    var stockLabel = document.createElement("label");
    stockLabel.className = "menu-admin__stock-label";
    stockLabel.appendChild(document.createTextNode("残数"));
    var stock = document.createElement("input");
    stock.type = "number";
    stock.min = "0";
    stock.max = "9999";
    stock.step = "1";
    stock.inputMode = "numeric";
    stock.className = "menu-admin__stock";
    stock.placeholder = "―";
    stock.setAttribute("data-id", id);
    stock.setAttribute("aria-label", displayName + "の本日残数（空欄は制限なし）");
    var row = localState[id] || {};
    var currentStock = row.stockDate === today && Number.isSafeInteger(row.remainingStock) ? row.remainingStock : null;
    stock.value = currentStock == null ? "" : String(currentStock);
    stock.dataset.original = stock.value;
    stock.dataset.date = today;
    stockLabel.appendChild(stock);
    return stockLabel;
  }

  function renderList() {
    if (!listRoot || !window.MenuCatalog) return;
    listRoot.innerHTML = "";
    var h2Sold = document.createElement("h2");
    h2Sold.className = "menu-admin__section-heading";
    h2Sold.textContent = "商品ごとの販売状況";
    listRoot.appendChild(h2Sold);
    var note = document.createElement("p");
    note.className = "menu-admin__stock-note";
    note.textContent = "残数は本日受取のみ。空欄＝制限なし、0＝本日分の受付終了。変更は自動保存。";
    listRoot.appendChild(note);
    var rice = document.createElement("div");
    rice.className = "menu-admin__item menu-admin__item--rice";
    var riceName = document.createElement("span");
    riceName.className = "menu-admin__name";
    riceName.textContent = "お米（おにぎり全種類の合計）";
    rice.appendChild(riceName);
    rice.appendChild(buildStockInput(MenuAvailability.riceStockId, "お米（おにぎり全種類の合計）"));
    listRoot.appendChild(rice);
    MenuCatalog.groups.forEach(function (group) {
      var sec = document.createElement("section");
      sec.className = "menu-admin__group";
      var h2 = document.createElement("h2");
      h2.className = "menu-admin__group-title";
      h2.textContent = group.label;
      sec.appendChild(h2);
      var ul = document.createElement("ul");
      ul.className = "menu-admin__items";
      group.items.forEach(function (item) {
        var sold = !!(localState[item.id] && localState[item.id].soldOut);
        var paused = !!(localState[item.id] && localState[item.id].suspended);
        var displayName = item.name.replace(/\s*[（(](?:モバイルオーダー限定|12月限定)[）)]/g, "");
        var li = document.createElement("li");
        li.className = "menu-admin__item" + (sold || paused ? " menu-admin__item--sold" : "");
        var name = document.createElement("span");
        name.className = "menu-admin__name";
        name.textContent = displayName;
        li.appendChild(name);
        [
          { field: "soldOut", text: "売り切れ", checked: sold },
          { field: "suspended", text: "販売休止", checked: paused }
        ].forEach(function (option) {
          var label = document.createElement("label");
          label.className = "menu-admin__label";
          var cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "menu-admin__check";
          cb.checked = option.checked;
          cb.setAttribute("data-id", item.id);
          cb.setAttribute("data-field", option.field);
          cb.setAttribute("aria-label", displayName + "を" + option.text + "にする");
          label.appendChild(cb);
          label.appendChild(document.createTextNode(option.text));
          li.appendChild(label);
        });
        var stockLabel = buildStockInput(item.id, displayName);
        li.appendChild(stockLabel);
        ul.appendChild(li);
      });
      sec.appendChild(ul);
      listRoot.appendChild(sec);
    });
  }

  function renderAll() {
    renderStoreClosedPanel();
    renderList();
  }

  function loadRemoteState() {
    var db = getDb();
    if (!db) {
      setError("接続できません。しばらくして開き直してください。");
      return Promise.resolve();
    }
    setError("");
    return db
      .collection(MenuAvailability.collection)
      .doc(MenuAvailability.docId)
      .get()
      .then(function (snap) {
        var data = snap.exists ? snap.data() : {};
        localState = data.items || {};
        storeClosedDate = data.storeClosedDate || "";
        if (
          data.storeClosed &&
          !MenuAvailability.isStoreClosedEffective(true, storeClosedDate)
        ) {
          return autoReleaseStoreClosedIfNeeded(true);
        }
        storeClosed = MenuAvailability.isStoreClosedEffective(
          !!data.storeClosed,
          storeClosedDate
        );
        renderAll();
      })
      .catch(function () {
        setError("読み込みに失敗しました。");
      });
  }

  function persistItem(id, soldOut, field) {
    var db = getDb();
    if (!db) return Promise.reject(new Error("db"));
    var payload = {
      items: {},
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    };
    payload.items[id] = {};
    payload.items[id][field] = soldOut;
    if (field === "soldOut" && soldOut) {
      payload.items[id].soldOutMessage = MenuAvailability.defaultMessage();
    }
    saving = true;
    setError("");
    return db
      .collection(MenuAvailability.collection)
      .doc(MenuAvailability.docId)
      .set(payload, { merge: true })
      .then(function () {
        localState[id] = Object.assign({}, localState[id], payload.items[id]);
        saving = false;
      })
      .catch(function () {
        saving = false;
        setError("保存に失敗しました。");
        return Promise.reject(new Error("save"));
      });
  }

  function persistStock(input) {
    var value = input.value.trim();
    if (value !== "" && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 9999)) {
      input.value = input.dataset.original;
      setError("残数は0〜9999の整数で入力してください。空欄は制限なしです。");
      return;
    }
    if (saving || savingStoreClosed) {
      input.value = input.dataset.original;
      setError("保存中です。少し待ってからもう一度入力してください。");
      return;
    }
    var id = input.getAttribute("data-id");
    var db = getDb();
    if (!db) { setError("接続できません。"); return; }
    var ref = db.collection(MenuAvailability.collection).doc(MenuAvailability.docId);
    var today = MenuAvailability.getJstDateString();
    saving = true;
    input.disabled = true;
    setError("");
    db.runTransaction(function (transaction) {
      return transaction.get(ref).then(function (snap) {
        var data = snap.exists ? snap.data() : {};
        var row = (data.items && data.items[id]) || {};
        var current = row.stockDate === today && row.remainingStock != null ? String(row.remainingStock) : "";
        if (input.dataset.date !== today || current !== input.dataset.original) throw new Error("stock_changed");
        var payload = {items: {}, updatedAt: firebase.firestore.FieldValue.serverTimestamp()};
        payload.items[id] = {remainingStock: value === "" ? null : Number(value), stockDate: today};
        transaction.set(ref, payload, {merge: true});
      });
    }).then(function () {
      saving = false;
      return loadRemoteState();
    }).catch(function (err) {
      saving = false;
      loadRemoteState().then(function () {
        setError(err.message === "stock_changed" ? "注文などで残数が変わりました。最新の残数を確認して、もう一度入力してください。" : "残数の保存に失敗しました。");
      });
    });
  }

  function autoReleaseStoreClosedIfNeeded(forcePersist) {
    if (!storeClosed && !forcePersist) return Promise.resolve();
    if (MenuAvailability.isStoreClosedEffective(storeClosed, storeClosedDate)) {
      storeClosed = true;
      renderAll();
      return Promise.resolve();
    }
    if (!forcePersist && savingStoreClosed) return Promise.resolve();
    return persistStoreClosed(false).then(function () {
      renderAll();
    });
  }

  function persistStoreClosed(closed) {
    var db = getDb();
    if (!db) return Promise.reject(new Error("db"));
    savingStoreClosed = true;
    setError("");
    return db
      .collection(MenuAvailability.collection)
      .doc(MenuAvailability.docId)
      .set(
        {
          storeClosed: closed,
          storeClosedDate: closed ? MenuAvailability.getJstDateString() : "",
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      )
      .then(function () {
        storeClosed = closed;
        storeClosedDate = closed ? MenuAvailability.getJstDateString() : "";
        savingStoreClosed = false;
      })
      .catch(function () {
        savingStoreClosed = false;
        setError("保存に失敗しました。");
        return Promise.reject(new Error("save"));
      });
  }

  if (storeClosedRoot) {
    storeClosedRoot.addEventListener("change", function (e) {
      var t = e.target;
      if (!t || !t.classList.contains("menu-admin__store-closed-check")) return;
      if (savingStoreClosed || saving) {
        t.checked = !t.checked;
        return;
      }
      var next = t.checked;
      var sec = t.closest(".menu-admin__store-closed");
      var badge = sec && sec.querySelector(".menu-admin__store-closed-badge");
      persistStoreClosed(next)
        .then(function () {
          if (sec) sec.classList.toggle("menu-admin__store-closed--on", next);
          if (badge) badge.hidden = !next;
        })
        .catch(function () {
          t.checked = !next;
        });
    });
  }

  if (listRoot) {
    listRoot.addEventListener("change", function (e) {
      var t = e.target;
      if (t && t.classList.contains("menu-admin__stock")) { persistStock(t); return; }
      if (!t || !t.classList.contains("menu-admin__check")) return;
      if (saving || savingStoreClosed) {
        t.checked = !t.checked;
        return;
      }
      var id = t.getAttribute("data-id");
      var soldOut = t.checked;

      var field = t.getAttribute("data-field") || "soldOut";
      persistItem(id, soldOut, field)
        .then(function () {
          renderList();
        })
        .catch(function () {
          t.checked = !soldOut;
        });
    });
  }

  loadRemoteState().then(function () {
    var db = getDb();
    if (!db) return;
    db.collection(MenuAvailability.collection).doc(MenuAvailability.docId).onSnapshot(function (snap) {
      var data = snap.exists ? snap.data() : {};
      localState = data.items || {};
      if (!saving && !(document.activeElement && document.activeElement.classList.contains("menu-admin__stock"))) renderList();
    }, function () { setError("残数の更新を取得できません。画面を開き直してください。"); });
  });

  var stockDisplayDate = MenuAvailability.getJstDateString();
  setInterval(function () {
    var today = MenuAvailability.getJstDateString();
    if (today !== stockDisplayDate && !saving) {
      stockDisplayDate = today;
      renderList();
    }
    autoReleaseStoreClosedIfNeeded(false).catch(function () {});
  }, 60000);
})();
