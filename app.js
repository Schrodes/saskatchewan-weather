
const SUPABASE_URL = "https://orfrazdmwawtjsvvujqq.supabase.co";
const SUPABASE_KEY = "sb_publishable_YLycirxPYdJbt1ejIeSXUQ__NvnAtJV";

let accessToken = "";
let refreshToken = "";
let tokenExpiresAt = 0;
let tokenRefreshPromise = null;
const TOKEN_REFRESH_MARGIN = 300000;
let weatherStations = [];
let historyCharts = [];
// --------------------------------------------------
// AUTOMATIC DASHBOARD REFRESH CONFIGURATION
// --------------------------------------------------
const DASHBOARD_REFRESH_INTERVAL = 60000;
const STATION_DELAYED_MINUTES = 15;
const STATION_OFFLINE_MINUTES = 30;
let dashboardRefreshTimer = null;
let dashboardRefreshInProgress = false;
let lastDisplayedReading = null;
let lastDisplayedWater = null;
let selectedAirTempPeriod = "24";
let selectedWaterTempPeriod = "24";


async function login() {
    const status = document.getElementById("connectionStatus");
    const email = document.getElementById("email").value;
    const password = document.getElementById("password").value;
    status.textContent = "Authenticating...";
    try {
        const response = await fetch(
            `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
            {
                method: "POST",
                headers: {
                    "apikey": SUPABASE_KEY,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ email, password })
            }
        );
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.msg || data.message || "Login failed");
        }
        accessToken = data.access_token;
	refreshToken = data.refresh_token;
	tokenExpiresAt = Date.now() + data.expires_in * 1000;
	console.log("Authentication token expires:",
    		new Date(tokenExpiresAt).toLocaleString());
        document.getElementById("password").value = "";
        document.getElementById("loginPanel").style.display = "none";
	document.getElementById("developmentButton").textContent =
    		"Development Logout";
        status.textContent = "Authentication successful";
        await loadStations();
	startDashboardRefresh();
    } catch (error) {
        status.textContent = `Login failed: ${error.message}`;
        console.error(error);
    }
}


async function loadStations() {
    const status = document.getElementById("connectionStatus");
    const selector = document.getElementById("stationSelect");
    try {
	await ensureValidAccessToken();
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/weather_stations?select=*&order=station_id`,
            {
	headers: getSupabaseHeaders()
            }
        );
        if (!response.ok) {
            throw new Error(`HTTP error ${response.status}`);
        }
        weatherStations = await response.json();
        if (accessToken) {
    		status.textContent =
        		`Development mode. Stations found: ${weatherStations.length}`;
	} else {
    		status.textContent = weatherStations.length > 0
        		? "Public weather dashboard"
        		: "No public weather stations currently available.";
	}
        selector.replaceChildren();
        weatherStations.forEach(station => {
            const option = document.createElement("option");
            option.value = station.station_id;
            option.textContent = station.station_name;
            selector.appendChild(option);
        });
        document.getElementById("stationSelector").style.display =
            weatherStations.length > 0 ? "block" : "none";
        displaySelectedStation();
    } catch (error) {
        status.textContent = `Station retrieval failed: ${error.message}`;
        console.error(error);
    }
}


async function loadLatestWater(stationId) {
    const station = weatherStations.find(s => s.station_id === stationId);
    if (!station?.sensors?.water_temperature) return null;
    await ensureValidAccessToken();
    const response = await fetch(
        `${SUPABASE_URL}/rest/v1/water_temperature_readings?station_id=eq.${stationId}&select=recorded_at,water_temperature&order=recorded_at.desc&limit=1`,
        { headers: getSupabaseHeaders(), cache: "no-store" }
    );
    if (!response.ok) throw new Error(`Water temperature HTTP ${response.status}`);
    return (await response.json())[0] ?? null;
}

async function safeLatestWater(stationId) {
    try { return await loadLatestWater(stationId); }
    catch (error) { console.error(error); return undefined; }
}

async function loadLatestWeather(stationId, card) {
    try {
	await ensureValidAccessToken();
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/weather_readings?station_id=eq.${stationId}&select=*&order=recorded_at.desc&limit=1`,
            {
	headers: getSupabaseHeaders()
            }
        );
        if (!response.ok) {
            throw new Error(`HTTP error ${response.status}`);
        }
        const readings = await response.json();
        const weather = document.createElement("div");
        weather.className = "weatherData";
        if (readings.length === 0) {
            weather.textContent = "No weather data available";
        } else {
	const r = readings[0];
    const water = await safeLatestWater(stationId);
    if (!card.isConnected) return;
    lastDisplayedWater = water ?? null;
	if (card.isConnected) {
    		lastDisplayedReading = r.recorded_at;
	}
	weather.innerHTML = buildWeatherDashboard(r, lastDisplayedWater);
        }
        card.appendChild(weather);
	if (card.isConnected)
    		updateStationStatus();
	if (readings.length > 0 && card.isConnected)
    		loadWeatherHistory(stationId, card);
    } catch (error) {
        const message = document.createElement("p");
        message.textContent = `Weather retrieval failed: ${error.message}`;
        card.appendChild(message);
        console.error(error);
    }
}



function formatValue(value, decimals, units) {
    if (value === null || value === undefined)
        return "N/A";
    return `${Number(value).toFixed(decimals)} ${units}`;
}



function displaySelectedStation() {
    const stationId = document.getElementById("stationSelect").value;
    const stationList = document.getElementById("stationList");
    const station = weatherStations.find(s => s.station_id === stationId);
    destroyHistoryCharts();
    stationList.replaceChildren();
    lastDisplayedReading = null;
    lastDisplayedWater = null;
    if (!station) return;
    const card = document.createElement("div");
    card.className = "station";
    const heading = document.createElement("h3");
    heading.textContent = `${station.station_id} - ${station.station_name}`;
    const location = document.createElement("p");
    location.textContent = station.location || "Location not configured";
    const visibility = document.createElement("p");
    visibility.textContent = station.active ? "Public" : "Private";
    const stationHeader = document.createElement("div");
	stationHeader.className = "stationHeader";
	const stationStatus = document.createElement("span");
	stationStatus.className = "stationStatus statusUnknown";
	stationStatus.textContent = "● Checking...";
	stationHeader.append(heading, stationStatus);
	card.append(stationHeader, location, visibility);	
    stationList.appendChild(card);
    loadLatestWeather(station.station_id, card);
}



function buildWeatherDashboard(r, water) {
    return `
        <div class="weatherTimestamp">
            Last updated: ${new Date(r.recorded_at).toLocaleString("en-CA", {timeZone: "America/Regina"})}
        </div>
        <div class="weatherGrid">
            <div class="weatherCard">
                <h3>Air Temperature</h3>
                <div class="mainReading temperatureColor">
                    ${formatValue(r.air_temp_avg, 1, "°C")}
                </div>
                ${readingRow("Daily Minimum", r.air_temp_daily_min, 1, "°C")}
                ${readingRow("Daily Maximum", r.air_temp_daily_max, 1, "°C")}
            </div>
            <div class="weatherCard">
                <h3>Humidity</h3>
                <div class="mainReading humidityColor">
                    ${formatValue(r.humidity_avg, 1, "%")}
                </div>
                ${readingRow("Daily Minimum", r.humidity_daily_min, 1, "%")}
                ${readingRow("Daily Maximum", r.humidity_daily_max, 1, "%")}
            </div>
<div class="weatherCard weatherCardWide">
    <h3>Wind Conditions</h3>
    <div class="windLayout">
        <div>
            <div class="mainReading windColor">
                ${formatValue(r.wind_speed_avg, 1, "km/h")}
            </div>
            <div class="readingLabel">Average Wind Speed</div>
            ${readingRow("Maximum Gust", r.wind_gust_max, 1, "km/h")}
            ${readingRow("Daily Maximum Gust", r.wind_gust_daily_max, 1, "km/h")}
            <div class="readingRow">
                <span class="readingLabel">Wind Direction</span>
                <span>${formatWindDirection(r.wind_direction)}</span>
            </div>
        </div>
        ${buildWindCompass(r.wind_direction)}
    </div>
</div>
            <div class="weatherCard weatherCardWide">
                <h3>Rainfall</h3>
                <div class="rainGrid">
                    ${rainReading("Last 10 Minutes", r.rainfall_interval)}
                    ${rainReading("Past Hour", r.rainfall_past_hour)}
                    ${rainReading("Past 24 Hours", r.rainfall_past_24_hours)}
                    ${rainReading("Today", r.rainfall_today)}
                </div>
            </div>
            <div class="weatherCard">
                <h3>Water Temperature</h3>
                <div class="mainReading humidityColor">
                    ${formatValue(water?.water_temperature, 1, "°C")}
                </div>
                <div class="weatherTimestamp">${water ? "Updated: " + new Date(water.recorded_at).toLocaleString("en-CA", {timeZone: "America/Regina"}) : "No water reading available"}</div>
            </div>
            <div class="weatherCard">
                <h3>Atmospheric Pressure</h3>
                <div class="mainReading">
                    ${formatValue(r.atmospheric_pressure, 1, "hPa")}
                </div>
            </div>
        </div>
    `;
}




function readingRow(label, value, decimals, units) {
    return `
        <div class="readingRow">
            <span class="readingLabel">${label}</span>
            <span>${formatValue(value, decimals, units)}</span>
        </div>
    `;
}




function rainReading(label, value) {
    return `
        <div class="rainReading">
            <div class="readingLabel">${label}</div>
            <div class="rainValue">${formatValue(value, 3, "in")}</div>
        </div>
    `;
}




function getCompassDirection(degrees) {
    if (degrees === null || degrees === undefined || !Number.isFinite(Number(degrees)))
        return "N/A";
    const directions = [
        "N", "NNE", "NE", "ENE",
        "E", "ESE", "SE", "SSE",
        "S", "SSW", "SW", "WSW",
        "W", "WNW", "NW", "NNW"
    ];
    const angle = ((Number(degrees) % 360) + 360) % 360;
    return directions[Math.round(angle / 22.5) % 16];
}




function formatWindDirection(degrees) {
    if (getCompassDirection(degrees) === "N/A")
        return "N/A";
    const angle = ((Number(degrees) % 360) + 360) % 360;
    return `${getCompassDirection(angle)} - ${Math.round(angle) % 360}°`;
}



function buildWindCompass(degrees) {
    const valid = getCompassDirection(degrees) !== "N/A";
    const angle = valid ? ((Number(degrees) % 360) + 360) % 360 : 0;
    let ticks = "";
    let labels = "";
    for (let a = 0; a < 360; a += 5) {
        const rad = a * Math.PI / 180;
        const inner = a % 45 === 0 ? 60 : 66;
        const x1 = 100 + 71 * Math.sin(rad);
        const y1 = 100 - 71 * Math.cos(rad);
        const x2 = 100 + inner * Math.sin(rad);
        const y2 = 100 - inner * Math.cos(rad);
        ticks += `<line x1="${x1}" y1="${y1}"
            x2="${x2}" y2="${y2}"
            stroke="${a % 45 === 0 ? "#cbd5e1" : "#64748b"}"
            stroke-width="${a % 45 === 0 ? 2 : 1}"/>`;
    }
    const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    directions.forEach((direction, i) => {
        const rad = i * Math.PI / 4;
        const x = 100 + 89 * Math.sin(rad);
        const y = 104 - 89 * Math.cos(rad);
        labels += `<text x="${x}" y="${y}"
            text-anchor="middle"
            font-size="${i % 2 === 0 ? 13 : 10}"
            font-weight="bold"
            fill="${i === 0 ? "#f87171" : "#cbd5e1"}">
            ${direction}</text>`;
    });
    return `
        <div class="windCompass">
            <svg viewBox="0 0 200 200">
                <circle cx="100" cy="100" r="76"
                    fill="#1f2937"
                    stroke="#64748b"
                    stroke-width="1.5"/>
                ${ticks}
                ${labels}
                ${valid ? `
                    <g transform="rotate(${angle} 100 100)">
                        <path d="M100 39 L111 108 L100 100 L89 108 Z"
                            fill="#5eead4"/>
                        <path d="M100 151 L111 108 L100 100 L89 108 Z"
                            fill="#475569"/>
                    </g>
                    <circle cx="100" cy="100" r="5" fill="#e5e7eb"/>
                ` : ""}
            </svg>
            <div class="compassDirection">
                ${formatWindDirection(degrees)}
            </div>
        </div>
    `;
}



async function loadWeatherHistory(stationId, card) {
    try {
	await ensureValidAccessToken();
        const now = Date.now();
        const interval = 10 * 60 * 1000;
        const end = Math.floor(now / interval) * interval;
        const start = end - 143 * interval;
        const since = new Date(start).toISOString();
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/weather_readings?station_id=eq.${stationId}&recorded_at=gte.${since}&select=recorded_at,air_temp_avg,humidity_avg,wind_speed_avg,wind_gust_max,rainfall_interval,water_temperature&order=recorded_at.asc`,
            {
	headers: getSupabaseHeaders()
            }
        );
        if (!response.ok)
            throw new Error(`HTTP error ${response.status}`);
        const readings = await response.json();
        if (!card.isConnected) return;
        const slots = new Map();
        readings.forEach(r => {
            const slot = Math.floor(new Date(r.recorded_at).getTime() / interval) * interval;
            slots.set(slot, r);
        });
	const labels = [];
	const temperatures = [];
	const humidity = [];
	const windSpeed = [];
	const windGust = [];
	const rainfall = [];
	const waterTemperature = [];

        for (let t = start; t <= end; t += interval) {
            const r = slots.get(t);
            labels.push(new Date(t).toLocaleString("en-CA", {
                timeZone: "America/Regina",
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false
            }));
            temperatures.push(r?.air_temp_avg ?? null);
            humidity.push(r?.humidity_avg ?? null);
		windSpeed.push(r?.wind_speed_avg ?? null);
		windGust.push(r?.wind_gust_max ?? null);
		rainfall.push(r?.rainfall_interval ?? null);
		waterTemperature.push(null);
        }
        let waterHistory = {labels, values: waterTemperature};
        let waterHistoryError = "";
        try { waterHistory = await fetchTemperatureHistory(stationId, "water_temperature", 24); }
        catch (error) { waterHistoryError = error.message; }
        if (!card.isConnected) return;
        const history = document.createElement("div");
        history.className = "historyGrid";
history.innerHTML = `

<div class="historyCard">
    <div class="historyHeader">
        <h3>Air Temperature</h3>
        <select id="airTempPeriod" class="historyPeriod">
            <option value="24">Past 24 Hours</option>
            <option value="168">Past 7 Days</option>
        </select>
    </div>
    <div class="chartContainer">
        <canvas id="temperatureChart"></canvas>
    </div>
    <div id="airTempMessage" class="historyMessage"></div>
</div>

    <div class="historyCard">
        <h3>Humidity - Past 24 Hours</h3>
        <div class="chartContainer">
            <canvas id="humidityChart"></canvas>
        </div>
    </div>
<div class="historyCard historyCardWide">
    <div class="historyHeader">
        <h3>Water Temperature</h3>
        <select id="waterTempPeriod" class="historyPeriod">
            <option value="24">Past 24 Hours</option>
            <option value="168">Past 7 Days</option>
        </select>
    </div>
    <div class="chartContainer">
        <canvas id="waterTemperatureChart"></canvas>
    </div>
    <div id="waterTempMessage" class="historyMessage"></div>
</div>


    <div class="historyCard historyCardWide">
        <h3>Wind Speed & Gusts - Past 24 Hours</h3>
        <div class="chartContainer">
            <canvas id="windChart"></canvas>
        </div>
    </div>
    <div class="historyCard historyCardWide">
        <h3>Rainfall - Past 24 Hours</h3>
        <div class="chartContainer">
            <canvas id="rainfallChart"></canvas>
        </div>
    </div>
`;
        card.appendChild(history);
        createHistoryChart("temperatureChart", labels, temperatures,
            "Air Temperature", "°C", "#f87171");
        createHistoryChart("humidityChart", labels, humidity,
            "Humidity", "%", "#60a5fa");
	createHistoryChart("waterTemperatureChart", waterHistory.labels, waterHistory.values,
    "Water Temperature", "°C", "#38bdf8");

setupTemperaturePeriod(
    stationId, "airTempPeriod", "temperatureChart",
    "airTempMessage", "air_temp_avg", labels, temperatures
);
setupTemperaturePeriod(
    stationId, "waterTempPeriod", "waterTemperatureChart",
    "waterTempMessage", "water_temperature", waterHistory.labels, waterHistory.values
);

	if (waterHistoryError) document.getElementById("waterTempMessage").textContent = `History retrieval failed: ${waterHistoryError}`;
    createWindHistoryChart("windChart", labels, windSpeed, windGust);
	createRainfallHistoryChart("rainfallChart", labels, rainfall);
	restoreTemperaturePeriods();
    } catch (error) {
        console.error("History retrieval failed:", error);
        if (!card.isConnected) return;
        const message = document.createElement("p");
        message.textContent = `History retrieval failed: ${error.message}`;
        card.appendChild(message);
    }
}


function createHistoryChart(canvasId, labels, values, title, units, color) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const chart = new Chart(canvas, {
        type: "line",
        data: {
            labels: labels,
            datasets: [{
                label: title,
                data: values,
                borderColor: color,
                backgroundColor: color + "18",
                borderWidth: 2,
                pointRadius: 0,
                pointHoverRadius: 5,
                tension: 0,
                fill: true,
                spanGaps: false
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: {
                mode: "index",
                intersect: false
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: context =>
                            `${title}: ${context.parsed.y.toFixed(1)} ${units}`
                    }
                }
            },
            scales: {
                x: {
                    ticks: {
                        color: "#9ca3af",
                        maxTicksLimit: 8,
                        maxRotation: 0
                    },
                    grid: {
                        color: "#263244"
                    }
                },
                y: {
                    ticks: {
                        color: "#9ca3af",
                        callback: value => `${Number(value).toFixed(1)} ${units}`
                    },
                    grid: {
                        color: "#374151"
                    }
                }
            }
        }
    });
    historyCharts.push(chart);
}


function destroyHistoryCharts() {
    historyCharts.forEach(chart => chart.destroy());
    historyCharts = [];
}


// --------------------------------------------------
// FUNCTION TO CREATE HISTORICAL WIND CHART
// --------------------------------------------------
function createWindHistoryChart(canvasId, labels, windSpeed, windGust) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const chart = new Chart(canvas, {
        type: "line",
        data: {
            labels: labels,
            datasets: [
                {
                    label: "Average Wind Speed",
                    data: windSpeed,
                    borderColor: "#5eead4",
                    backgroundColor: "#5eead418",
                    borderWidth: 2,
                    pointRadius: 0,
                    pointHoverRadius: 5,
                    tension: 0,
                    fill: true,
                    spanGaps: false
                },
                {
                    label: "Maximum Gust",
                    data: windGust,
                    borderColor: "#fbbf24",
                    borderWidth: 2,
                    pointRadius: 0,
                    pointHoverRadius: 5,
                    tension: 0,
                    fill: false,
                    spanGaps: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: {
                mode: "index",
                intersect: false
            },
            plugins: {
                legend: {
                    display: true,
                    labels: {
                        color: "#e5e7eb",
                        usePointStyle: true
                    }
                },
                tooltip: {
                    callbacks: {
                        label: context =>
                            `${context.dataset.label}: ${context.parsed.y.toFixed(1)} km/h`
                    }
                }
            },
            scales: {
                x: {
                    ticks: {
                        color: "#9ca3af",
                        maxTicksLimit: 12,
                        maxRotation: 0
                    },
                    grid: {
                        color: "#263244"
                    }
                },
                y: {
                    beginAtZero: true,
                    ticks: {
                        color: "#9ca3af",
                        callback: value => `${value} km/h`
                    },
                    grid: {
                        color: "#374151"
                    }
                }
            }
        }
    });
    historyCharts.push(chart);
}


// --------------------------------------------------
// FUNCTION TO CREATE HISTORICAL RAINFALL CHART
// --------------------------------------------------
function createRainfallHistoryChart(canvasId, labels, rainfall) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const chart = new Chart(canvas, {
        type: "bar",
        data: {
            labels: labels,
            datasets: [{
                label: "Rainfall",
                data: rainfall,
                backgroundColor: "#60a5fa",
                borderColor: "#93c5fd",
                borderWidth: 1,
                borderRadius: 2,
                barPercentage: 0.9,
                categoryPercentage: 1.0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: {
                mode: "index",
                intersect: false
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: context =>
                            `Rainfall: ${context.parsed.y.toFixed(5)} in`
                    }
                }
            },
            scales: {
                x: {
                    ticks: {
                        color: "#9ca3af",
                        maxTicksLimit: 12,
                        maxRotation: 0
                    },
                    grid: {
                        color: "#263244"
                    }
                },
                y: {
                    beginAtZero: true,
                    suggestedMax: 0.05,
                    ticks: {
                        color: "#9ca3af",
                        callback: value => `${value} in`
                    },
                    grid: {
                        color: "#374151"
                    }
                }
            }
        }
    });
    historyCharts.push(chart);
}



// --------------------------------------------------
// FUNCTION TO MANAGE TEMPERATURE HISTORY PERIOD
// --------------------------------------------------
function setupTemperaturePeriod(stationId, selectId, canvasId,
    messageId, field, originalLabels, originalValues) {
    const selector = document.getElementById(selectId);
    const canvas = document.getElementById(canvasId);
    const message = document.getElementById(messageId);
    const chart = Chart.getChart(canvas);
    let requestId = 0;
    function updateMessage(values) {
        message.textContent = values.every(v => v === null)
            ? "No temperature data available" : "";
    }
    updateMessage(originalValues);
selector.addEventListener("change", async () => {
    if (selectId === "airTempPeriod")
        selectedAirTempPeriod = selector.value;
    if (selectId === "waterTempPeriod")
        selectedWaterTempPeriod = selector.value;
    const currentRequest = ++requestId;
    const hours = Number(selector.value);
        message.textContent = "Loading historical data...";
        try {
            const data = hours === 24 && field !== "water_temperature"
                ? { labels: originalLabels, values: originalValues }
                : await fetchTemperatureHistory(stationId, field, hours);
            if (!canvas.isConnected || currentRequest !== requestId)
                return;
            chart.data.labels = data.labels;
            chart.data.datasets[0].data = data.values;
            chart.update("none");
            updateMessage(data.values);
        } catch (error) {
            if (!canvas.isConnected || currentRequest !== requestId)
                return;
            message.textContent = `History retrieval failed: ${error.message}`;
            chart.data.labels = [];
            chart.data.datasets[0].data = [];
            chart.update("none");
            console.error(error);
        }
    });
}



// --------------------------------------------------
// FUNCTION TO RETRIEVE EXTENDED TEMPERATURE HISTORY
// --------------------------------------------------
async function fetchTemperatureHistory(stationId, field, hours) {
    await ensureValidAccessToken();
    const interval = 10 * 60 * 1000;
    const end = Math.floor(Date.now() / interval) * interval;
    const slotCount = hours * 6;
    const start = end - (slotCount - 1) * interval;
    const since = new Date(start).toISOString();
    const until = new Date(end + interval).toISOString();
    const table = field === "water_temperature" ? "water_temperature_readings" : "weather_readings";
    const station = weatherStations.find(s => s.station_id === stationId);
    const pageSize = 500;
    let offset = 0;
    let readings = [];
    while (field !== "water_temperature" || station?.sensors?.water_temperature) {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/${table}?station_id=eq.${stationId}&recorded_at=gte.${since}&recorded_at=lt.${until}&select=recorded_at,${field}&order=recorded_at.asc&limit=${pageSize}&offset=${offset}`,
            {
	headers: getSupabaseHeaders()
            }
        );
        if (!response.ok)
            throw new Error(`HTTP error ${response.status}`);
        const page = await response.json();
        readings.push(...page);
        if (page.length < pageSize)
            break;
        offset += page.length;
    }
    const slots = new Map();
    readings.forEach(r => {
        const slot = Math.floor(
            new Date(r.recorded_at).getTime() / interval
        ) * interval;
        slots.set(slot, r[field]);
    });
    const labels = [];
    const values = [];
    for (let t = start; t <= end; t += interval) {
        labels.push(new Date(t).toLocaleString("en-CA", {
            timeZone: "America/Regina",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false
        }));
        values.push(slots.get(t) ?? null);
    }
    return { labels, values };
}



// --------------------------------------------------
// FUNCTION TO START AUTOMATIC DASHBOARD REFRESH
// --------------------------------------------------
function startDashboardRefresh() {
    stopDashboardRefresh();
    dashboardRefreshTimer = setInterval(
        refreshDashboard, DASHBOARD_REFRESH_INTERVAL
    );
}
// --------------------------------------------------
// FUNCTION TO STOP AUTOMATIC DASHBOARD REFRESH
// --------------------------------------------------
function stopDashboardRefresh() {
    if (dashboardRefreshTimer !== null) {
        clearInterval(dashboardRefreshTimer);
        dashboardRefreshTimer = null;
    }
}


// --------------------------------------------------
// FUNCTION TO CHECK FOR NEW WEATHER DATA
// --------------------------------------------------
async function refreshDashboard() {
    updateStationStatus();
    if (dashboardRefreshInProgress)
    	return;
    const selector = document.getElementById("stationSelect");
    const stationId = selector.value;
    const card = document.querySelector("#stationList .station");
    if (!stationId || !card)
    	return;	
    dashboardRefreshInProgress = true;
    try {
	await ensureValidAccessToken();
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/weather_readings?station_id=eq.${stationId}&select=*&order=recorded_at.desc&limit=1`,
            {
	headers: getSupabaseHeaders(),
                cache: "no-store"
            }
        );
        if (!response.ok)
            throw new Error(`HTTP error ${response.status}`);
        const readings = await response.json();
        if (!card.isConnected || selector.value !== stationId)
            return;
        if (readings.length === 0)
            return;
        const r = readings[0];
        const water = await safeLatestWater(stationId);
        if (!card.isConnected || selector.value !== stationId) return;
        const waterChanged = water !== undefined && (water?.recorded_at !== lastDisplayedWater?.recorded_at || water?.water_temperature !== lastDisplayedWater?.water_temperature);
        if (water !== undefined) lastDisplayedWater = water;
        if (r.recorded_at === lastDisplayedReading && !waterChanged) {
            console.log("Dashboard refresh: No new weather data");
            return;
        }
        console.log("Dashboard refresh: New weather data available");
        console.log("Previous report:", lastDisplayedReading);
        console.log("New report:", r.recorded_at);
	await updateDashboardReadings(stationId, card, r);
	updateStationStatus();
    } catch (error) {
        console.error("Dashboard refresh failed:", error);
    } finally {
        dashboardRefreshInProgress = false;
    }
}



// --------------------------------------------------
// FUNCTION TO RESTORE TEMPERATURE HISTORY SELECTIONS
// --------------------------------------------------
function restoreTemperaturePeriods() {
    const air = document.getElementById("airTempPeriod");
    const water = document.getElementById("waterTempPeriod");
    if (air && air.value !== selectedAirTempPeriod) {
        air.value = selectedAirTempPeriod;
        air.dispatchEvent(new Event("change"));
    }
    if (water && water.value !== selectedWaterTempPeriod) {
        water.value = selectedWaterTempPeriod;
        water.dispatchEvent(new Event("change"));
    }
}



// --------------------------------------------------
// FUNCTION TO UPDATE DASHBOARD WITH NEW WEATHER DATA
// --------------------------------------------------
async function updateDashboardReadings(stationId, card, r) {
    if (!card.isConnected)
        return;
    const weather = card.querySelector(".weatherData");
    if (!weather)
        return;
    weather.innerHTML = buildWeatherDashboard(r, lastDisplayedWater);
    lastDisplayedReading = r.recorded_at;
    destroyHistoryCharts();
    const history = card.querySelector(".historyGrid");
    if (history)
        history.remove();
    await loadWeatherHistory(stationId, card);
    if (card.isConnected)
        console.log("Dashboard refresh: Update complete");
}



// --------------------------------------------------
// FUNCTION TO UPDATE WEATHER STATION STATUS
// --------------------------------------------------
function updateStationStatus() {
    const status = document.querySelector(".stationStatus");
    if (!status)
        return;
    if (!lastDisplayedReading) {
        status.className = "stationStatus statusUnknown";
        status.textContent = "● No Data";
        return;
    }
    const ageMinutes = Math.max(0,
        (Date.now() - new Date(lastDisplayedReading).getTime()) / 60000);
    const minutes = Math.floor(ageMinutes);
    if (ageMinutes > STATION_OFFLINE_MINUTES) {
        status.className = "stationStatus statusOffline";
        status.textContent = "● Offline";
    } else if (ageMinutes > STATION_DELAYED_MINUTES) {
        status.className = "stationStatus statusDelayed";
        status.textContent = "● Delayed";
    } else {
        status.className = "stationStatus statusOnline";
        status.textContent = "● Online";
    }
    status.textContent += ` (${minutes} min ago)`;
}



// --------------------------------------------------
// FUNCTION TO RENEW SUPABASE AUTHENTICATION TOKEN
// --------------------------------------------------
async function renewAccessToken() {
    if (!refreshToken)
        throw new Error("No refresh token available");
    if (tokenRefreshPromise)
        return tokenRefreshPromise;
    tokenRefreshPromise = (async () => {
        console.log("Supabase: Renewing authentication token");
        const response = await fetch(
            `${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,
            {
                method: "POST",
                headers: {
                    "apikey": SUPABASE_KEY,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    refresh_token: refreshToken
                })
            }
        );
        const data = await response.json();
        if (!response.ok)
            throw new Error(data.msg || data.message ||
                "Token renewal failed");
        accessToken = data.access_token;
        refreshToken = data.refresh_token;
        tokenExpiresAt = Date.now() + data.expires_in * 1000;
        console.log("Supabase: Token renewed successfully");
        console.log("New token expiry:",
            new Date(tokenExpiresAt).toLocaleString());
    })();
    try {
        await tokenRefreshPromise;
    } finally {
        tokenRefreshPromise = null;
    }
}


// --------------------------------------------------
// FUNCTION TO CHECK SUPABASE AUTHENTICATION TOKEN
// --------------------------------------------------
async function ensureValidAccessToken() {
    if (!accessToken)
        return;
    if (Date.now() >= tokenExpiresAt - TOKEN_REFRESH_MARGIN)
        await renewAccessToken();
}



// --------------------------------------------------
// FUNCTION TO TOGGLE DEVELOPMENT LOGIN PANEL
// --------------------------------------------------
function toggleDevelopmentLogin() {
    if (accessToken) {
        window.location.reload();
        return;
    }
    const panel = document.getElementById("loginPanel");
    panel.style.display =
        panel.style.display === "none" ? "block" : "none";
}



// --------------------------------------------------
// FUNCTION TO BUILD SUPABASE REQUEST HEADERS
// --------------------------------------------------
function getSupabaseHeaders() {
    const headers = {
        "apikey": SUPABASE_KEY
    };
    if (accessToken)
        headers["Authorization"] = `Bearer ${accessToken}`;
    return headers;
}



// --------------------------------------------------
// INITIALIZE PUBLIC WEATHER DASHBOARD
// --------------------------------------------------
document.addEventListener("DOMContentLoaded", async () => {
    await loadStations();
    startDashboardRefresh();
});

















