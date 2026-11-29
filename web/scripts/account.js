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
let currentUserEmail = "account";

function authHeaders(extra = {}) {
    return {
        "X-Tab-Session": tabSessionId,
        ...extra,
    };
}

function showMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle("error", isError);
}

function updateProfileSummary(profile) {
    profileName.textContent = profile.displayName || "Account name";
    profileRole.textContent = profile.role || "Role";
}

async function loadProfile() {
    try {
        const response = await fetch("/api/auth/profile", {
            headers: authHeaders(),
            credentials: "same-origin",
        });
        if (response.status === 401) {
            location.replace(`/html/login.html?returnTo=${encodeURIComponent(location.pathname + location.search)}`);
            return;
        }
        if (!response.ok) throw new Error("Could not load account details.");

        const data = await response.json();
        const profile = data.profile ?? {};
        displayNameInput.value = profile.displayName ?? "";
        roleInput.value = profile.role ?? "";
        phoneInput.value = profile.phone ?? "";
        emailInput.value = profile.email ?? "";
        updateProfileSummary(profile);

        currentUserEmail = profile.email || "account";
        const savedPhoto = localStorage.getItem(`mdd_profile_photo:${currentUserEmail}`);
        if (savedPhoto) profilePicture.src = savedPhoto;

        const meResponse = await fetch("/api/auth/me", {
            headers: authHeaders(),
            credentials: "same-origin",
        });
        if (meResponse.ok) {
            const me = await meResponse.json();
            if (!emailInput.value) emailInput.value = me.user.email;
            currentUserEmail = me.user.email || currentUserEmail;
        }
    } catch (error) {
        showMessage(error.message, true);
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

        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not save details.");

        updateProfileSummary(data.profile);
        showMessage("Personal details saved.");
    } catch (error) {
        showMessage(error.message, true);
    } finally {
        saveButton.disabled = false;
    }
});

changePhotoButton.addEventListener("click", () => photoInput.click());

photoInput.addEventListener("change", () => {
    const file = photoInput.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        showMessage("Choose a PNG, JPEG, or WebP image.", true);
        return;
    }
    if (file.size > 2 * 1024 * 1024) {
        showMessage("Photo must be smaller than 2 MB.", true);
        return;
    }

    const reader = new FileReader();
    reader.onload = () => {
        profilePicture.src = reader.result;
        localStorage.setItem(`mdd_profile_photo:${currentUserEmail}`, reader.result);
        showMessage("Profile photo updated.");
    };
    reader.readAsDataURL(file);
});

logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;
    try {
        const response = await fetch("/api/auth/logout", {
            method: "POST",
            headers: authHeaders(),
            credentials: "same-origin",
        });
        if (!response.ok) throw new Error("Could not sign out.");
        sessionStorage.removeItem("mdd_tab_session");
        location.replace("/html/login.html");
    } catch (error) {
        showMessage(error.message, true);
        logoutButton.disabled = false;
    }
});

loadProfile();
