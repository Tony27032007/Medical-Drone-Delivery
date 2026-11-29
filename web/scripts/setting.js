(() => {
// Shared with the dashboard (getLocationData.js reads refreshSeconds)
const SETTINGS_KEY = "mdd_settings";
const DEFAULT_SETTINGS = {
    notifyConnectivity: true,
    notifyApprovals: true,
    notifyDelivery: false,
    refreshSeconds: 2,
};
const REFRESH_CHOICES_SECONDS = [2, 5, 15, 30];

const tabSessionId =
    sessionStorage.getItem("mdd_tab_session") ??
    new URLSearchParams(location.search).get("tab");

const form = document.querySelector("#settings-form");
const inputs = {
    notifyConnectivity: document.querySelector("#notify-connectivity"),
    notifyApprovals: document.querySelector("#notify-approvals"),
    notifyDelivery: document.querySelector("#notify-delivery"),
    refreshSeconds: document.querySelector("#refresh-seconds"),
};
const saveButton = document.querySelector("#save-settings");
const resetButton = document.querySelector("#reset-settings");
const settingsMessage = document.querySelector("#settings-message");
const sessionDetail = document.querySelector("#session-detail");
const statusList = document.querySelector("#system-status");
const statusChecked = document.querySelector("#status-checked");
const refreshStatusButton = document.querySelector("#refresh-status");
const signOutButton = document.querySelector("#sign-out");
const signOutMessage = document.querySelector("#signout-message");

let savedSettings = { ...DEFAULT_SETTINGS };

const timeFormat = new Intl.DateTimeFormat("en-AU", {
    hour: "numeric",
    minute: "2-digit",
});

function authHeaders() {
    return tabSessionId ? { "X-Tab-Session": tabSessionId } : {};
}

function goToLogin() {
    location.replace(
        `/html/login.html?returnTo=${encodeURIComponent(location.pathname + location.search)}`,
    );
}

function showMessage(element, text, isError = false) {
    element.textContent = text;
    element.classList.toggle("error", isError);
}

// ---------- preferences ----------

function cleanSettings(value) {
    const settings = { ...DEFAULT_SETTINGS };
    for (const key of ["notifyConnectivity", "notifyApprovals", "notifyDelivery"]) {
        if (typeof value?.[key] === "boolean") settings[key] = value[key];
    }
    const seconds = Number(value?.refreshSeconds);
    if (REFRESH_CHOICES_SECONDS.includes(seconds)) settings.refreshSeconds = seconds;
    return settings;
}

function loadSettings() {
    try {
        return cleanSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY)));
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

function readForm() {
    return {
        notifyConnectivity: inputs.notifyConnectivity.checked,
        notifyApprovals: inputs.notifyApprovals.checked,
        notifyDelivery: inputs.notifyDelivery.checked,
        refreshSeconds: Number(inputs.refreshSeconds.value),
    };
}

function fillForm(settings) {
    inputs.notifyConnectivity.checked = settings.notifyConnectivity;
    inputs.notifyApprovals.checked = settings.notifyApprovals;
    inputs.notifyDelivery.checked = settings.notifyDelivery;
    inputs.refreshSeconds.value = String(settings.refreshSeconds);
}

function hasUnsavedChanges() {
    return JSON.stringify(readForm()) !== JSON.stringify(savedSettings);
}

function updateSaveState() {
    const changed = hasUnsavedChanges();
    saveButton.disabled = !changed;
    if (changed) showMessage(settingsMessage, "Unsaved changes");
    else if (settingsMessage.textContent === "Unsaved changes") showMessage(settingsMessage, "");
}

form.addEventListener("change", updateSaveState);

form.addEventListener("submit", (event) => {
    event.preventDefault();
    const settings = cleanSettings(readForm());
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
        savedSettings = settings;
        saveButton.disabled = true;
        showMessage(settingsMessage, "Settings saved.");
    } catch {
        showMessage(settingsMessage, "This browser could not save your settings.", true);
    }
});

resetButton.addEventListener("click", () => {
    fillForm(DEFAULT_SETTINGS);
    updateSaveState();
    if (hasUnsavedChanges()) {
        showMessage(settingsMessage, "Defaults restored. Select Save changes to keep them.");
    }
});

window.addEventListener("beforeunload", (event) => {
    if (hasUnsavedChanges()) event.preventDefault();
});

// ---------- session ----------

async function loadSession() {
    try {
        const response = await fetch("/api/auth/me", {
            headers: authHeaders(),
            credentials: "same-origin",
            cache: "no-store",
        });
        if (response.status === 401) {
            goToLogin();
            return;
        }
        if (!response.ok) return;
        const { user } = await response.json();
        const signedIn = new Date(user?.signedInAt);
        const expires = new Date(user?.expiresAt);
        if (Number.isNaN(signedIn.getTime()) || Number.isNaN(expires.getTime())) return;
        sessionDetail.textContent =
            `Signed in at ${timeFormat.format(signedIn)} · ends when this tab is closed ` +
            `or at ${timeFormat.format(expires)}`;
    } catch {
        // Keep the default text if the server can't be reached
    }
}

// ---------- system status ----------

const BADGE_CLASSES = {
    ok: "badge badge-ok",
    alert: "badge badge-alert",
    info: "badge",
};

function statusItem(service) {
    const item = document.createElement("div");
    item.className = "item";

    const content = document.createElement("div");
    content.className = "content";
    const name = document.createElement("h3");
    name.textContent = service.name;
    const detail = document.createElement("h4");
    detail.textContent = service.detail;
    content.append(name, detail);

    const badge = document.createElement("span");
    badge.className = BADGE_CLASSES[service.status] ?? BADGE_CLASSES.info;
    badge.textContent = service.label;

    item.append(content, badge);
    return item;
}

function statusNote(text) {
    const note = document.createElement("p");
    note.className = "setting-note";
    note.textContent = text;
    return note;
}

async function loadSystemStatus() {
    refreshStatusButton.disabled = true;
    try {
        const response = await fetch("/api/system-status", {
            headers: authHeaders(),
            credentials: "same-origin",
            cache: "no-store",
        });
        if (response.status === 401) {
            goToLogin();
            return;
        }
        if (!response.ok) throw new Error(`Server returned ${response.status}.`);

        const data = await response.json();
        const services = Array.isArray(data.services) ? data.services : [];
        statusList.replaceChildren(
            ...(services.length
                ? services.map(statusItem)
                : [statusNote("No services reported.")]),
        );
        statusChecked.textContent = `Checked at ${timeFormat.format(new Date(data.checkedAt ?? Date.now()))}`;
    } catch (error) {
        statusList.replaceChildren(
            statusItem({
                name: "Application server",
                detail: error instanceof TypeError
                    ? "The server could not be reached"
                    : `Status check failed: ${error.message}`,
                status: "alert",
                label: "Offline",
            }),
        );
        statusChecked.textContent = `Checked at ${timeFormat.format(new Date())}`;
    } finally {
        refreshStatusButton.disabled = false;
    }
}

refreshStatusButton.addEventListener("click", loadSystemStatus);

// ---------- sign out ----------

signOutButton.addEventListener("click", async () => {
    signOutButton.disabled = true;
    showMessage(signOutMessage, "");
    try {
        const response = await fetch("/api/auth/logout", {
            method: "POST",
            headers: authHeaders(),
            credentials: "same-origin",
        });
        // 401 means the session had already ended, which is still signed out
        if (!response.ok && response.status !== 401) {
            throw new Error("Could not sign out.");
        }
        sessionStorage.removeItem("mdd_tab_session");
        location.replace("/html/login.html");
    } catch (error) {
        showMessage(
            signOutMessage,
            error instanceof TypeError
                ? "Unable to reach the server. Try signing out again."
                : error.message,
            true,
        );
        signOutButton.disabled = false;
    }
});

savedSettings = loadSettings();
fillForm(savedSettings);
updateSaveState();
loadSession();
loadSystemStatus();
})();
