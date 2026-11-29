import "dotenv/config";
import { IncomingMessage, ServerResponse } from "node:http";
import {
    SubscriptionsAPI,
    LocationRetreivalAPI,
    NetworkAvailabilityAPI,
    GetAddressAPI,
} from "./externalApis.js";
import { getDrones, getEvents } from "../simulator.js";

const POLLING_RATE = process.env.POLLING_RATE;

// API Handler
export async function HandleAPIs(req, res, url) {
    const routes = {
        "/api/device-locations": GetLocationData,
        "/api/notification-destination": NotificationHandler,
        "/api/drones": GetDrones,
        "/api/events": GetEvents,
        "/api/system-status": GetSystemStatus,
    };
    const handler = routes[url];
    if (!handler) {
        sendJson(res, 404, { error: "Not found." });
        return;
    }
    await handler(req, res);
}

// Same JSON reply helper as routes/auth.js
function sendJson(res, status, value) {
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(value));
}

// Handler for the route: /api/drones
// Current status of every simulated drone
/**
 * @param { IncomingMessage } req
 * @param { ServerResponse } res
 */
export function GetDrones(req, res) {
    if (req.method !== "GET") {
        sendJson(res, 405, { error: "Method not allowed." });
        return;
    }
    sendJson(res, 200, { drones: getDrones() });
}

// Handler for the route: /api/events
// Event history, newest first. Optional ?limit=20
/**
 * @param { IncomingMessage } req
 * @param { ServerResponse } res
 */
export function GetEvents(req, res) {
    if (req.method !== "GET") {
        sendJson(res, 405, { error: "Method not allowed." });
        return;
    }
    const limit = Number(new URL(req.url, "http://localhost").searchParams.get("limit"));
    sendJson(res, 200, {
        events: getEvents(Number.isInteger(limit) && limit > 0 ? limit : 50),
    });
}

const NOTIFICATION_DESTINATION = null;

const SIMULATOR_TICK_MS = Number(process.env.SIMULATOR_TICK_MS) || 2000;

function formatUptime(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
}

// Handler for the route: /api/system-status
// Read-only health summary for the Settings page. Reports only whether
// credentials are set, never their values.
/**
 * @param { IncomingMessage } req
 * @param { ServerResponse } res
 */
export function GetSystemStatus(req, res) {
    if (req.method !== "GET") {
        sendJson(res, 405, { error: "Method not allowed." });
        return;
    }

    const drones = getDrones();
    const offline = drones.filter((drone) => drone.connection === "offline").length;
    const newestUpdate = Math.max(
        0,
        ...drones.map((drone) => Date.parse(drone.lastSeen) || 0),
    );
    const simulatorRunning =
        drones.length > 0 &&
        Date.now() - newestUpdate < Math.max(SIMULATOR_TICK_MS * 3, 10_000);
    const telstraConfigured = Boolean(process.env.CLIENT_ID && process.env.CLIENT_SECRET);

    sendJson(res, 200, {
        checkedAt: new Date().toISOString(),
        services: [
            {
                name: "Application server",
                detail: `Running for ${formatUptime(Math.floor(process.uptime()))}`,
                status: "ok",
                label: "Online",
            },
            {
                name: "Drone simulator",
                detail: simulatorRunning
                    ? `${drones.length} drones · ${offline} offline`
                    : "No recent updates from the simulated fleet",
                status: simulatorRunning ? "ok" : "alert",
                label: simulatorRunning ? "Running" : "Stopped",
            },
            {
                name: "Telstra network APIs",
                detail: telstraConfigured
                    ? "Client credentials are set"
                    : "CLIENT_ID and CLIENT_SECRET are not set; using the simulator",
                status: telstraConfigured ? "ok" : "info",
                label: telstraConfigured ? "Configured" : "Not configured",
            },
            {
                name: "Google geocoding",
                detail: process.env.GOOGLE_API_KEY
                    ? "API key is set"
                    : "GOOGLE_API_KEY is not set",
                status: process.env.GOOGLE_API_KEY ? "ok" : "info",
                label: process.env.GOOGLE_API_KEY ? "Configured" : "Not configured",
            },
            {
                name: "Loss-of-connectivity alerts",
                detail: NOTIFICATION_DESTINATION
                    ? "Telstra sends alerts to this server"
                    : "No notification address is set yet",
                status: NOTIFICATION_DESTINATION ? "ok" : "info",
                label: NOTIFICATION_DESTINATION ? "Configured" : "Not configured",
            },
        ],
    });
}

// Devices keyed by MSISDN
const devices = new Map();

class Device {
    constructor(
        msisdn = null,
        subscriptionId = null,
        notificationDestination = null,
        ipv4Address = null,
        ipv6Address = null,
        phoneNumber = null,
        latitude = null,
        longitude = null,
    ) {
        this.msisdn = msisdn;
        this.subscriptionId = subscriptionId;
        this.notificationDestination = notificationDestination;
        this.ipv4Address = ipv4Address;
        this.ipv6Address = ipv6Address;
        this.phoneNumber = phoneNumber;
        this.latitude = latitude;
        this.longitude = longitude;
    }
}

async function subDevices() {
    const res =
        (await SubscriptionsAPI([
            {
                msisdn: [...devices.entries()]
                    .filter(([_, device]) => device.subscriptionId !== null)
                    .map(([key]) => key),
                notificationDestination: NOTIFICATION_DESTINATION,
            },
        ])) ?? null;

    if (res !== null) {
        const resBody = await res.json();

        for (const sub of resBody.subscriptions ?? []) {
            devices[sub.msisdn].subscriptionId = sub.subscriptionId;
            devices[sub.msisdn].notificationDestination =
                sub.notificationDestination;
        }

        return res.status;
    }

    return null;
}

function dispatchDrone() {
    // TODO: Implement drone dispatch logic
}

// Handler for the route: /device-locations
// Sends device locations to clients using Server-Sent Events.

/**
 * @param { import("node:http").IncomingMessage } req
 * @param { import("node:http").ServerResponse } res
 */
export function GetLocationData(req, res, dummy=false) {
    res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
    });

    let closed = false;
    let timeout;

    // Detect client disconnection
    res.on("close", () => {
        closed = true;
        clearTimeout(timeout);
    });

    async function poll(dummy=false) {
        if (closed) return;
        
        if (dummy = true) {

        }
        try {
            // Retrieve locations for all registered devices
            const devLocations = await Promise.all(
                Array.from(devices, async ([msisdn, dev]) => {
                    try {
                        const apiRes = await LocationRetreivalAPI({
                            ipv4Address: dev.ipv4Address,
                        });

                        if (!apiRes?.ok) return null;

                        const resBody = await apiRes.json();

                        const latitude = resBody?.area?.center?.latitude;
                        const longitude = resBody?.area?.center?.longitude;

                        if (
                            latitude == null ||
                            longitude == null ||
                            !Number.isFinite(Number(latitude)) ||
                            !Number.isFinite(Number(longitude))
                        ) {
                            return null;
                        }

                        return {
                            device: msisdn,
                            location: {
                                latitude: Number(latitude),
                                longitude: Number(longitude),
                            },
                        };
                    } catch (error) {
                        console.error(
                            `Location retrieval failed for ${msisdn}:`,
                            error.message,
                        );

                        return null;
                    }
                }),
            );

            const validLocations = devLocations.filter(
                (location) => location !== null,
            );

            // Send SSE event
            if (!closed && !res.destroyed) {
                res.write(
                    `event: tick\n` +
                        `data: ${JSON.stringify(validLocations)}\n\n`,
                );
            }
        } catch (error) {
            console.error("SSE polling error:", error.message);
        }

        // Schedule next poll
        if (!closed && !res.destroyed) {
            timeout = setTimeout(poll, POLLING_RATE);
        }
    }

    // Start polling
    poll(dummy=dummy);
}

// Handler for the route: /notification-destination
/**
 * @param { IncomingMessage } req
 * @param { ServerResponse } res
 */
export async function NotificationHandler(req, res) {
    // Accept notification
    res.writeHead(202);
    res.end();

    // Process notificaiton
    const lossOfConnectReason = {
        UE_DETACHED_MME: 0,
        UE_DETACHED_SGSN: 1,
        MAX_DETECTION_TIME_EXPIRED_MME: 2,
        MAX_DETECTION_TIME_EXPIRED_SGSN: 3,
        UE_PURGED_MME: 4,
        UE_PURGED_SGSN: 5,
        DEREGISTERED_AMF: 6,
        MAX_DETECTION_TIME_EXPIRED_AMF: 7,
        PURGED_AMF: 8,
    };

    let rawBody = "";
    for await (const chunk of req) {
        rawBody += chunk;
    }
    const body = JSON.parse(rawBody) ?? null;
    if (body === null) {
        return;
    }

    // Send notification to dashboard
    // TODO: Connect with frontend

    // Handle loss of connection reason
    const locationAvailability = new Map();
    for (const report of body.monitoringEventReports) {
        let netAvailable = false;

        // Get location via a reverse geocoding API
        const dev = devices.get(report.msisdn);
        const address = await GetAddressAPI(dev.latitude, dev.longitude);
        const suburb = address.suburb;
        const state = address.state;
        const postcode = address.postcode;
        const key = `${suburb}|${state}|${postcode}`;

        // Check if network is down at location
        if (locationAvailability.has(key)) {
            if (locationAvailability.get(key)) {
                netAvailable = true;
            }
        } else {
            const res =
                (await NetworkAvailabilityAPI(suburb, state, postcode)) ?? null;
            if (res !== null) {
                const resBody = await res.json();
                if (res.ok && !resBody.current) {
                    netAvailable = true;
                }
                locationAvailability.set(key, netAvailable);
            }
        }

        // Handle loss of connection
        switch (report.lossOfConnectReason) {
            case lossOfConnectReason.UE_DETACHED_MME:
            case lossOfConnectReason.UE_DETACHED_SGSN:
            case lossOfConnectReason.DEREGISTERED_AMF:
                // Handle detached/deregistration
                break;
            case lossOfConnectReason.MAX_DETECTION_TIME_EXPIRED_MME:
            case lossOfConnectReason.MAX_DETECTION_TIME_EXPIRED_SGSN:
            case lossOfConnectReason.MAX_DETECTION_TIME_EXPIRED_AMF:
                // Handle connectivity timeout
                break;
            case lossOfConnectReason.UE_PURGED_MME:
            case lossOfConnectReason.UE_PURGED_SGSN:
            case lossOfConnectReason.PURGED_AMF:
                // Handle purged registration
                break;
        }
    }
}
