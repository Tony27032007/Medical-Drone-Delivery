// Refresh rate chosen on the Settings page (saved in this browser); 2 s by default
const REFRESH_CHOICES_SECONDS = [2, 5, 15, 30];
const API_REFRESH_MS = (() => {
    try {
        const seconds = Number(JSON.parse(localStorage.getItem("mdd_settings"))?.refreshSeconds);
        return REFRESH_CHOICES_SECONDS.includes(seconds) ? seconds * 1000 : 2000;
    } catch {
        return 2000;
    }
})();
const EVENT_LIMIT = 25;
const GOOGLE_MAPS_API_KEY = "AIzaSyBpr3lDoX-eZ0zcNjrphmrU7BoHU6-8hz8";

const elements = {
    connection: document.querySelector("#connection-state"),
    updatedAt: document.querySelector("#updated-at"),
    totalDrones: document.querySelector("#total-drones"),
    activeDrones: document.querySelector("#active-drones"),
    offlineDrones: document.querySelector("#offline-drones"),
    dashboardMessage: document.querySelector("#dashboard-message"),
    fleetList: document.querySelector("#fleet-list"),
    eventList: document.querySelector("#event-list"),
    mapFallback: document.querySelector("#map-fallback"),
};

const tabSessionId =
    sessionStorage.getItem("mdd_tab_session") ??
    new URLSearchParams(location.search).get("tab");
const mapMarkers = new Map();
let map;
let infoWindow;
let hasCenteredMap = false;
let refreshInProgress = false;

function apiHeaders() {
    return tabSessionId ? { "X-Tab-Session": tabSessionId } : {};
}

async function fetchJson(path) {
    const response = await fetch(path, {
        headers: apiHeaders(),
        credentials: "same-origin",
        cache: "no-store",
    });
    if (!response.ok) {
        if (response.status === 401) {
            throw new Error("Your sign-in session has expired. Sign in again.");
        }
        throw new Error(`Server returned ${response.status}.`);
    }
    return response.json();
}

function formatTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Time unavailable";
    return new Intl.DateTimeFormat("en-AU", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    }).format(date);
}

function makeBadge(text, modifier = "") {
    const badge = document.createElement("span");
    badge.className = `status-badge ${modifier}`.trim();
    badge.textContent = text;
    return badge;
}

function showEmpty(container, message) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = message;
    container.replaceChildren(empty);
}

function renderDrones(drones) {
    elements.totalDrones.textContent = String(drones.length);
    elements.activeDrones.textContent = String(
        drones.filter((drone) => drone.status !== "idle").length,
    );
    elements.offlineDrones.textContent = String(
        drones.filter((drone) => drone.connection === "offline").length,
    );

    if (drones.length === 0) {
        showEmpty(elements.fleetList, "The simulator has no drones configured.");
        updateMapMarkers([]);
        return;
    }

    const cards = drones.map((drone) => {
        const card = document.createElement("article");
        card.className = "fleet-card";

        const heading = document.createElement("div");
        heading.className = "fleet-card-heading";
        const name = document.createElement("strong");
        name.textContent = drone.id;
        heading.append(name);
        heading.append(
            makeBadge(
                drone.connection,
                drone.connection === "offline" ? "is-alert" : "is-ok",
            ),
        );

        const route = document.createElement("p");
        route.className = "fleet-card-route";
        route.textContent = drone.destination
            ? `${drone.payload ?? "Delivery"} → ${drone.destination}`
            : drone.status === "idle"
              ? "At supply hub"
              : drone.status;

        const details = document.createElement("div");
        details.className = "fleet-card-details";
        const status = document.createElement("span");
        status.textContent = drone.status;
        const batteryGroup = document.createElement("span");
        batteryGroup.className = "battery-details";
        batteryGroup.textContent = `Battery ${drone.battery}%`;
        details.append(status, batteryGroup);

        card.append(heading, route, details);
        return card;
    });

    elements.fleetList.replaceChildren(...cards);
    updateMapMarkers(drones);
}

function renderEvents(events) {
    if (events.length === 0) {
        showEmpty(elements.eventList, "No simulator events yet. New events will appear here.");
        return;
    }

    const cards = events.map((event) => {
        const card = document.createElement("article");
        card.className = `event-card${event.level === "alert" ? " is-alert" : event.level === "ok" ? " is-ok" : ""}`;

        const heading = document.createElement("div");
        heading.className = "event-card-heading";
        const source = document.createElement("strong");
        source.textContent = `${event.droneId} · ${event.type}`;
        const time = document.createElement("time");
        time.dateTime = event.time;
        time.textContent = formatTime(event.time);
        heading.append(source, time);

        const message = document.createElement("p");
        message.textContent = event.message;
        card.append(heading, message);
        return card;
    });

    elements.eventList.replaceChildren(...cards);
}

function updateConnectionState(isConnected, message = "") {
    elements.connection.textContent = isConnected ? "Connected" : "Connection issue";
    elements.connection.classList.toggle("is-connected", isConnected);
    elements.connection.classList.toggle("is-error", !isConnected);
    elements.dashboardMessage.hidden = !message;
    elements.dashboardMessage.textContent = message;
}

async function refreshDashboard() {
    if (refreshInProgress) return;
    refreshInProgress = true;

    const [droneResult, eventResult] = await Promise.allSettled([
        fetchJson("/api/drones"),
        fetchJson(`/api/events?limit=${EVENT_LIMIT}`),
    ]);
    const errors = [];

    if (droneResult.status === "fulfilled") {
        renderDrones(Array.isArray(droneResult.value.drones) ? droneResult.value.drones : []);
    } else {
        errors.push(`Fleet data: ${droneResult.reason.message}`);
    }

    if (eventResult.status === "fulfilled") {
        renderEvents(Array.isArray(eventResult.value.events) ? eventResult.value.events : []);
    } else {
        errors.push(`Events: ${eventResult.reason.message}`);
    }

    const connected = errors.length === 0;
    updateConnectionState(connected, errors.join(" "));
    if (connected) {
        elements.updatedAt.textContent = `Updated ${formatTime(new Date())}`;
    }
    refreshInProgress = false;
}

function updateMapMarkers(drones) {
    if (!map) return;

    const currentIds = new Set();
    const bounds = new google.maps.LatLngBounds();

    for (const drone of drones) {
        const latitude = Number(drone.latitude);
        const longitude = Number(drone.longitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;

        currentIds.add(drone.id);
        const position = { lat: latitude, lng: longitude };
        let marker = mapMarkers.get(drone.id);
        if (!marker) {
            marker = new google.maps.Marker({
                map,
                position,
                title: `${drone.id} · ${drone.status}`,
                label: { text: drone.id.replace("DRN-", ""), color: "#fff" },
            });
            marker.addListener("click", () => {
                const details = document.createElement("div");
                const title = document.createElement("strong");
                title.textContent = drone.id;
                const status = document.createElement("p");
                status.textContent = `${drone.status} · ${drone.connection} · ${drone.battery}% battery`;
                details.append(title, status);
                infoWindow.setContent(details);
                infoWindow.open({ map, anchor: marker });
            });
            mapMarkers.set(drone.id, marker);
        } else {
            marker.setPosition(position);
            marker.setTitle(`${drone.id} · ${drone.status}`);
        }
        bounds.extend(position);
    }

    for (const [id, marker] of mapMarkers) {
        if (!currentIds.has(id)) {
            marker.setMap(null);
            mapMarkers.delete(id);
        }
    }

    if (!hasCenteredMap && !bounds.isEmpty()) {
        map.fitBounds(bounds, 48);
        hasCenteredMap = true;
    }
}

async function initializeMap() {
    try {
        await loadGoogleMaps();
        const { Map, InfoWindow } = await google.maps.importLibrary("maps");
        map = new Map(document.querySelector("#map"), {
            center: { lat: -37.8136, lng: 144.9631 },
            zoom: 11,
            mapTypeControl: true,
            streetViewControl: false,
            fullscreenControl: true,
        });
        infoWindow = new InfoWindow();
        updateMapMarkers([]);
    } catch (error) {
        console.error("Could not initialize the drone map:", error);
        elements.mapFallback.hidden = false;
    }
}

function loadGoogleMaps() {
    if (window.google?.maps?.importLibrary) {
        return Promise.resolve();
    }

    const callbackName = "__mddGoogleMapsReady";
    return new Promise((resolve, reject) => {
        window[callbackName] = () => {
            delete window[callbackName];
            resolve();
        };

        const script = document.createElement("script");
        const parameters = new URLSearchParams({
            key: GOOGLE_MAPS_API_KEY,
            v: "weekly",
            callback: callbackName,
        });
        script.src = `https://maps.googleapis.com/maps/api/js?${parameters}`;
        script.async = true;
        script.onerror = () => {
            delete window[callbackName];
            reject(new Error("Google Maps JavaScript API failed to load."));
        };
        document.head.append(script);
    });
}

initializeMap();
refreshDashboard();
window.setInterval(refreshDashboard, API_REFRESH_MS);
