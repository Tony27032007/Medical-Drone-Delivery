(() => {
// Refresh as often as the simulator ticks (2 s by default)
const REFRESH_MS = 2000;
// The simulator keeps its newest 200 events in memory
const EVENT_LIMIT = 200;

const tabSessionId =
    sessionStorage.getItem("mdd_tab_session") ??
    new URLSearchParams(location.search).get("tab");

const searchInput = document.querySelector("#log-search");
const typeSelect = document.querySelector("#log-type");
const levelSelect = document.querySelector("#log-level");
const tableBody = document.querySelector("#log-body");
const summary = document.querySelector("#log-summary");
const statusLine = document.querySelector("#log-status");

// level from the simulator → badge text and colour class
const LEVELS = {
    info: { label: "Info", className: "badge" },
    ok: { label: "OK", className: "badge badge-ok" },
    alert: { label: "Alert", className: "badge badge-alert" },
};

let allEvents = [];
let lastSignature = "";
let refreshInProgress = false;

const timeFormat = new Intl.DateTimeFormat("en-AU", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
});

const clockFormat = new Intl.DateTimeFormat("en-AU", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
});

function formatTime(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : timeFormat.format(date);
}

function capitalise(text) {
    return text ? text[0].toUpperCase() + text.slice(1) : "";
}

function setStatus(text, isError = false) {
    statusLine.textContent = text;
    statusLine.classList.toggle("is-error", isError);
}

function messageRow(text) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.className = "log-empty";
    cell.textContent = text;
    row.append(cell);
    return row;
}

function eventRow(event) {
    const row = document.createElement("tr");

    const time = document.createElement("time");
    time.dateTime = event.time;
    time.textContent = formatTime(event.time);

    const level = LEVELS[event.level] ?? LEVELS.info;
    const badge = document.createElement("span");
    badge.className = level.className;
    badge.textContent = level.label;

    const cells = [time, event.droneId ?? "—", capitalise(event.type), event.message ?? "", badge];
    for (const content of cells) {
        const cell = document.createElement("td");
        cell.append(content);
        row.append(cell);
    }
    return row;
}

function matchesFilters(event) {
    const query = searchInput.value.trim().toLowerCase();
    if (typeSelect.value && event.type !== typeSelect.value) return false;
    if (levelSelect.value && event.level !== levelSelect.value) return false;
    if (!query) return true;
    return [event.droneId, event.type, event.message]
        .some((value) => String(value ?? "").toLowerCase().includes(query));
}

function render() {
    if (allEvents.length === 0) {
        tableBody.replaceChildren(messageRow("No events yet. New simulator events will appear here."));
        summary.textContent = "0 events";
        return;
    }

    const visible = allEvents.filter(matchesFilters);
    tableBody.replaceChildren(
        ...(visible.length
            ? visible.map(eventRow)
            : [messageRow("No events match your search or filters.")]),
    );
    summary.textContent =
        visible.length === allEvents.length
            ? `${allEvents.length} events`
            : `Showing ${visible.length} of ${allEvents.length} events`;
}

async function refresh() {
    if (refreshInProgress) return;
    refreshInProgress = true;
    try {
        const response = await fetch(`/api/events?limit=${EVENT_LIMIT}`, {
            headers: tabSessionId ? { "X-Tab-Session": tabSessionId } : {},
            credentials: "same-origin",
            cache: "no-store",
        });
        if (response.status === 401) {
            location.replace(
                `/html/login.html?returnTo=${encodeURIComponent(location.pathname + location.search)}`,
            );
            return;
        }
        if (!response.ok) throw new Error(`Server returned ${response.status}.`);

        const data = await response.json();
        const events = Array.isArray(data.events) ? data.events : [];

        // Only redraw when something changed, so the table doesn't flicker
        const signature = `${events.length}:${events[0]?.id ?? ""}`;
        if (signature !== lastSignature) {
            lastSignature = signature;
            allEvents = events;
            render();
        }
        setStatus(`Live · updated ${clockFormat.format(new Date())}`);
    } catch (error) {
        setStatus(
            error instanceof TypeError
                ? "Unable to reach the server. Retrying…"
                : `Could not load events: ${error.message} Retrying…`,
            true,
        );
        if (allEvents.length === 0) {
            tableBody.replaceChildren(messageRow("Events could not be loaded yet."));
        }
    } finally {
        refreshInProgress = false;
    }
}

searchInput.addEventListener("input", render);
typeSelect.addEventListener("change", render);
levelSelect.addEventListener("change", render);

refresh();
window.setInterval(refresh, REFRESH_MS);
})();
