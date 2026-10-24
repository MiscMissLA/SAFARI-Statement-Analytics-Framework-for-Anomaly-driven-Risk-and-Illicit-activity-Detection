const API_URL = "http://127.0.0.1:8000";

const simulateBtn = document.getElementById("simulateBtn");

const buttonText = document.getElementById("buttonText");
const buttonLoader = document.getElementById("buttonLoader");

const modelName = document.getElementById("modelName");
const probability = document.getElementById("probability");
const probabilityBar = document.getElementById("probabilityBar");

const prediction = document.getElementById("prediction");
const riskLevel = document.getElementById("riskLevel");
const riskDescription = document.getElementById("riskDescription");

const eventBadge = document.getElementById("eventBadge");
const riskCard = document.getElementById("riskCard");

const eventTable = document.getElementById("eventTable");
const eventCount = document.getElementById("eventCount");


let eventNumber = 0;


/* ============================================================
   SIMULATE EVENT
   ============================================================ */

simulateBtn.addEventListener("click", async () => {

    setLoading(true);

    try {

        const response = await fetch(
            `${API_URL}/simulate`
        );

        if (!response.ok) {

            throw new Error(
                `API returned ${response.status}`
            );

        }

        const data = await response.json();

        updateDashboard(data);

        addEventToTable(data);

    } catch (error) {

        console.error(error);

        alert(
            "Could not connect to the SAFARI backend.\n\n" +
            "Make sure FastAPI is running."
        );

    } finally {

        setLoading(false);

    }

});


/* ============================================================
   UPDATE DASHBOARD
   ============================================================ */

function updateDashboard(data) {

    const model = data.model;

    const probabilityValue =
        Number(data.probability);

    const percentage =
        (probabilityValue * 100).toFixed(2);


    modelName.textContent =
        model;

    probability.textContent =
        `${percentage}%`;

    probabilityBar.style.width =
        `${percentage}%`;

    prediction.textContent =
        data.prediction;

    riskLevel.textContent =
        data.risk_level;

    if (data.risk_level === "HIGH") {

        eventBadge.textContent =
            "HIGH RISK";

        eventBadge.className =
            "badge high";

        riskCard.className =
            "metric-card risk-card high";

        riskDescription.textContent =
            "Fraud risk detected";

    } else {

        eventBadge.textContent =
            "LOW RISK";

        eventBadge.className =
            "badge low";

        riskCard.className =
            "metric-card risk-card low";

        riskDescription.textContent =
            "No high-risk signal detected";

    }

}


/* ============================================================
   ADD EVENT TO TABLE
   ============================================================ */

function addEventToTable(data) {

    eventNumber++;

    const emptyRow =
        document.getElementById("emptyRow");

    if (emptyRow) {
        emptyRow.remove();
    }


    const row =
        document.createElement("tr");


    const probabilityValue =
        (Number(data.probability) * 100)
        .toFixed(2);


    const riskClass =
        data.risk_level === "HIGH"
            ? "high"
            : "low";


    row.innerHTML = `

        <td>
            SIM-${String(eventNumber).padStart(3, "0")}
        </td>

        <td>
            ${data.model}
        </td>

        <td>
            ${probabilityValue}%
        </td>

        <td>
            ${data.prediction}
        </td>

        <td>
            <span class="badge ${riskClass}">
                ${data.risk_level}
            </span>
        </td>

    `;


    eventTable.prepend(row);


    eventCount.textContent =
        `${eventNumber} event${eventNumber === 1 ? "" : "s"}`;

}


/* ============================================================
   BUTTON LOADING STATE
   ============================================================ */

function setLoading(isLoading) {

    simulateBtn.disabled =
        isLoading;


    if (isLoading) {

        buttonText.textContent =
            "PROCESSING";

        buttonLoader.classList.remove(
            "hidden"
        );

    } else {

        buttonText.textContent =
            "SIMULATE EVENT";

        buttonLoader.classList.add(
            "hidden"
        );

    }

}