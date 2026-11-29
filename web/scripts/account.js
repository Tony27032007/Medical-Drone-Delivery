(() => {
const tabSessionId = sessionStorage.getItem("mdd_tab_session")
    ?? new URLSearchParams(location.search).get("tab");

const form = document.querySelector("#profile-form");
const displayNameInput = document.querySelector("#display-name");
const roleInput = document.querySelector("#role");
const phoneInput = document.querySelector("#phone");
const emailInput = document.querySelector("#email");
const profileName = document.querySelector("#profile-name");
const profileRole = document.querySelector("#profile-role");
const profilePicture = document.querySelector("#profile-picture");
const photoInput = document.querySelector("#photo-input");
const changePhotoButton = document.querySelector("#change-photo");
const saveButton = document.querySelector("#save-profile");
const logoutButton = document.querySelector("#logout");
const message = document.querySelector("#profile-message");
const signInTime = document.querySelector("#sign-in-time");

// Saved photos are shrunk to this size so they fit in browser storage
const PHOTO_SIZE = 320;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

let currentUserEmail = null;

function authHeaders(extra = {}) {
    return {
        "X-Tab-Session": tabSessionId,
        ...extra,
    };
}

function goToLogin() {
    location.replace(
        `/html/login.html?returnTo=${encodeURIComponent(location.pathname + location.search)}`,
    );
}

function showMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle("error", isError);
}

// The proxy can answer with plain text (e.g. 502), so don't assume JSON
async function readJson(response) {
    try {
        return await response.json();
    } catch {
        return {};
    }
}

function photoKey() {
    return `mdd_profile_photo:${currentUserEmail}`;
}

function updateProfileSummary(profile) {
    profileName.textContent = profile.displayName || "Account name";
    profileRole.textContent = profile.role || "Role";
}

function showSignInTime(signedInAt) {
    const time = new Date(signedInAt);
    if (!signedInAt || Number.isNaN(time.getTime())) return;
    signInTime.textContent = `Signed in ${time.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
    })}`;
}

async function loadProfile() {
    try {
        const [profileResponse, meResponse] = await Promise.all([
            fetch("/api/auth/profile", {
                headers: authHeaders(),
                credentials: "same-origin",
            }),
            fetch("/api/auth/me", {
                headers: authHeaders(),
                credentials: "same-origin",
            }),
        ]);
        if (profileResponse.status === 401 || meResponse.status === 401) {
            goToLogin();
            return;
        }
        if (!profileResponse.ok) throw new Error("Could not load account details.");

        const { profile = {} } = await readJson(profileResponse);
        const me = meResponse.ok ? await readJson(meResponse) : {};

        displayNameInput.value = profile.displayName ?? "";
        roleInput.value = profile.role ?? "";
        phoneInput.value = profile.phone ?? "";
        emailInput.value = profile.email || me.user?.email || "";
        updateProfileSummary(profile);
        showSignInTime(me.user?.signedInAt);

        currentUserEmail = emailInput.value || null;
        if (currentUserEmail) {
            try {
                const savedPhoto = localStorage.getItem(photoKey());
                if (savedPhoto) profilePicture.src = savedPhoto;
            } catch {
                // Storage can be blocked (e.g. private mode); keep the default photo
            }
        }

        if (!profile.displayName) {
            showMessage("Fill in your details and select Save changes.");
        }
    } catch (error) {
        showMessage(
            error instanceof TypeError
                ? "Unable to reach the server. Refresh to try again."
                : error.message,
            true,
        );
    }
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    saveButton.disabled = true;
    showMessage("Saving...");

    try {
        const response = await fetch("/api/auth/profile", {
            method: "PUT",
            headers: authHeaders({ "Content-Type": "application/json" }),
            credentials: "same-origin",
            body: JSON.stringify({
                displayName: displayNameInput.value,
                role: roleInput.value,
                phone: phoneInput.value,
            }),
        });
        if (response.status === 401) {
            goToLogin();
            return;
        }

        const data = await readJson(response);
        if (!response.ok) throw new Error(data.error || "Could not save details.");

        updateProfileSummary(data.profile);
        showMessage("Personal details saved.");
    } catch (error) {
        showMessage(
            error instanceof TypeError
                ? "Unable to reach the server. Your changes were not saved."
                : error.message,
            true,
        );
    } finally {
        saveButton.disabled = false;
    }
});

changePhotoButton.addEventListener("click", () => photoInput.click());

// Crops the image to a square and shrinks it so it fits in localStorage
function resizePhoto(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
            const side = Math.min(image.naturalWidth, image.naturalHeight);
            const canvas = document.createElement("canvas");
            canvas.width = PHOTO_SIZE;
            canvas.height = PHOTO_SIZE;
            canvas.getContext("2d").drawImage(
                image,
                (image.naturalWidth - side) / 2,
                (image.naturalHeight - side) / 2,
                side,
                side,
                0,
                0,
                PHOTO_SIZE,
                PHOTO_SIZE,
            );
            URL.revokeObjectURL(url);
            resolve(canvas.toDataURL("image/jpeg", 0.85));
        };
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("That image could not be read."));
        };
        image.src = url;
    });
}

photoInput.addEventListener("change", async () => {
    const file = photoInput.files?.[0];
    photoInput.value = ""; // allow choosing the same file again
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        showMessage("Choose a PNG, JPEG, or WebP image.", true);
        return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
        showMessage("Photo must be smaller than 5 MB.", true);
        return;
    }

    try {
        const dataUrl = await resizePhoto(file);
        profilePicture.src = dataUrl;
        if (!currentUserEmail) {
            showMessage("Photo shown, but it can't be saved until your account loads.", true);
            return;
        }
        try {
            localStorage.setItem(photoKey(), dataUrl);
            showMessage("Profile photo updated on this browser.");
        } catch {
            showMessage("Photo shown, but this browser could not save it.", true);
        }
    } catch (error) {
        showMessage(error.message, true);
    }
});

logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;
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
            error instanceof TypeError
                ? "Unable to reach the server. Try signing out again."
                : error.message,
            true,
        );
        logoutButton.disabled = false;
    }
});

loadProfile();
})();
