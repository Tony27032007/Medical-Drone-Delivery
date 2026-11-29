import { EventEmitter } from "node:events";

// ---------------------------------------------------------------------------
// Simulated drone fleet
// Pretends to be real delivery drones so the dashboard has data to show
// without the Telstra API keys. Every tick, each drone moves, uses battery,
// and may lose its network connection.
// ---------------------------------------------------------------------------

const TICK_MS = Number(process.env.SIMULATOR_TICK_MS) || 2000; // how often the fleet updates
const STEP_DEGREES = 0.004; // how far a drone moves each tick (~400 m)
const CONNECTION_LOSS_CHANCE = 0.03; // 3% chance per tick that a flying drone goes offline
const RECONNECT_AFTER_TICKS = [5, 10]; // offline drones come back after 5–10 ticks
const MAX_EVENTS = 200; // keep only the newest events in memory

// Where drones start and return to (Melbourne CBD)
const BASE = { name: "Medical supply hub", latitude: -37.8136, longitude: 144.9631 };

const HOSPITALS = [
    { name: "Royal Melbourne Hospital", latitude: -37.799, longitude: 144.956 },
    { name: "The Alfred", latitude: -37.8456, longitude: 144.9822 },
    { name: "Austin Hospital", latitude: -37.7563, longitude: 145.0588 },
    { name: "Box Hill Hospital", latitude: -37.8136, longitude: 145.1188 },
    { name: "Monash Medical Centre", latitude: -37.9206, longitude: 145.1219 },
];

const PAYLOADS = ["Blood units", "Insulin", "Antivenom", "Defibrillator", "Vaccines"];

// Other files can listen for new events with: simulator.on("event", (event) => { ... })
export const simulator = new EventEmitter();

const drones = [];
const events = [];
let nextEventId = 1;
let timer = null;

function randomItem(list) {
    return list[Math.floor(Math.random() * list.length)];
}

function randomBetween(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
}

/**
 * Saves an event and tells any listeners about it.
 * @param {object} drone
 * @param {"delivery" | "alert" | "telemetry"} type
 * @param {"info" | "ok" | "alert"} level  matches the .badge colours in the UI
 * @param {string} message
 */
function recordEvent(drone, type, level, message) {
    const event = {
        id: nextEventId++,
        time: new Date().toISOString(),
        droneId: drone.id,
        type,
        level,
        message,
    };
    events.unshift(event); // newest first
    if (events.length > MAX_EVENTS) events.pop();
    simulator.emit("event", event);
    return event;
}

function createDrone(number) {
    return {
        id: `DRN-${String(number).padStart(3, "0")}`,
        status: "idle", // idle → delivering → returning → idle
        connection: "online", // online | offline
        latitude: BASE.latitude,
        longitude: BASE.longitude,
        battery: 100,
        payload: null,
        destination: null,
        offlineTicksLeft: 0,
        lastSeen: new Date().toISOString(),
    };
}

/**
 * Moves the drone one step toward a target.
 * @returns {boolean} true when the drone has arrived
 */
function moveToward(drone, target) {
    const dLat = target.latitude - drone.latitude;
    const dLng = target.longitude - drone.longitude;
    const distance = Math.hypot(dLat, dLng);

    if (distance <= STEP_DEGREES) {
        drone.latitude = target.latitude;
        drone.longitude = target.longitude;
        return true;
    }

    drone.latitude += (dLat / distance) * STEP_DEGREES;
    drone.longitude += (dLng / distance) * STEP_DEGREES;
    return false;
}

function updateConnection(drone) {
    if (drone.connection === "offline") {
        drone.offlineTicksLeft -= 1;
        if (drone.offlineTicksLeft <= 0) {
            drone.connection = "online";
            recordEvent(drone, "alert", "ok", "Network connection restored");
        }
        return;
    }

    // Only flying drones can drop out of coverage
    if (drone.status !== "idle" && Math.random() < CONNECTION_LOSS_CHANCE) {
        drone.connection = "offline";
        drone.offlineTicksLeft = randomBetween(...RECONNECT_AFTER_TICKS);
        recordEvent(drone, "alert", "alert", "Lost network connection");
    }
}

function updateFlight(drone) {
    if (drone.status === "idle") {
        drone.battery = Math.min(100, drone.battery + 5); // charging at base
        // Take a new job once charged enough
        if (drone.battery >= 60 && Math.random() < 0.3) {
            drone.status = "delivering";
            drone.destination = randomItem(HOSPITALS);
            drone.payload = randomItem(PAYLOADS);
            recordEvent(
                drone,
                "delivery",
                "info",
                `Departed with ${drone.payload} to ${drone.destination.name}`,
            );
        }
        return;
    }

    drone.battery = Math.max(0, drone.battery - 1);

    if (drone.status === "delivering" && moveToward(drone, drone.destination)) {
        recordEvent(
            drone,
            "delivery",
            "ok",
            `Delivered ${drone.payload} to ${drone.destination.name}`,
        );
        drone.status = "returning";
        drone.payload = null;
        return;
    }

    if (drone.status === "returning" && moveToward(drone, BASE)) {
        recordEvent(drone, "delivery", "info", "Returned to base");
        drone.status = "idle";
        drone.destination = null;
    }
}

function tick() {
    for (const drone of drones) {
        updateFlight(drone);
        updateConnection(drone);
        // We only "hear" from a drone while it is online
        if (drone.connection === "online") drone.lastSeen = new Date().toISOString();
    }
}

/**
 * Starts the fleet. Safe to call more than once.
 * @param {number} droneCount
 */
export function startSimulator(droneCount = 5) {
    if (timer) return;
    for (let i = 1; i <= droneCount; i++) drones.push(createDrone(i));
    timer = setInterval(tick, TICK_MS);
    timer.unref(); // don't keep Node running just for the simulator
}

export function stopSimulator() {
    clearInterval(timer);
    timer = null;
}

/**
 * Current state of every drone (copies, so callers can't change the simulator).
 */
export function getDrones() {
    // offlineTicksLeft is internal bookkeeping, so it is left out
    return drones.map(({ offlineTicksLeft, ...drone }) => ({
        ...drone,
        destination: drone.destination?.name ?? null,
    }));
}

/**
 * Newest events first.
 * @param {number} limit
 */
export function getEvents(limit = 50) {
    return events.slice(0, limit);
}
