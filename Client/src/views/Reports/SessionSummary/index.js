/**
=========================================================
* UF BRAVO Platform
=========================================================

* Copyright 2025 by Jackson Cagle, Fixel Institute
* The source code is made available under a Creative Common NonCommercial ShareAlike License (CC BY-NC-SA 4.0) (https://creativecommons.org/licenses/by-nc-sa/4.0/) 

 =========================================================

* The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
*/

import { useEffect, useState, useMemo } from "react";
import { useNavigate, useParams } from "react-router-dom";
import ReactMarkdown from "react-markdown";

import {
  Autocomplete,
  Box,
  Divider,
  Card,
  Collapse,
  Grid,
  Dialog,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody
} from "@mui/material";

import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import MDInput from "components/MDInput";
import FormField from "components/MDInput/FormField";
import MDButton from "components/MDButton";
import LoadingProgress from "components/LoadingProgress";
import MuiAlertDialog from "components/MuiAlertDialog";

import DatabaseLayout from "layouts/DatabaseLayout";

import { SessionController } from "database/session-control";
import { usePlatformContext, setContextState } from "context";
import { dictionary, dictionaryLookup } from "assets/translation";

// The AI output embeds LaTeX symbols (e.g. $\rightarrow$); convert them to unicode
// since no math renderer is installed.
const LATEX_SYMBOLS = {
  rightarrow: "→", to: "→", leftarrow: "←", leftrightarrow: "↔",
  pm: "±", times: "×", approx: "≈", leq: "≤", geq: "≥", mu: "µ",
};

const cleanLatex = (text) => (text || "")
  .replace(/\$\\([a-zA-Z]+)\$/g, (match, name) => LATEX_SYMBOLS[name] || match);

const inlineCodeSx = {
  fontFamily: "monospace",
  fontSize: "0.85em",
  backgroundColor: "rgba(0, 0, 0, 0.06)",
  borderRadius: "4px",
  padding: "1px 5px",
  whiteSpace: "nowrap",
};

const markdownComponents = {
  h1: (props) => <MDTypography variant="h4" mt={3} mb={1} {...props} />,
  h2: (props) => <MDTypography variant="h5" mt={3} mb={1} {...props} />,
  h3: (props) => (
    <MDTypography variant="h6" component="h3" mt={3} mb={1} sx={{ borderBottom: "1px solid #e0e0e0", pb: 0.5 }} {...props} />
  ),
  p: (props) => <MDTypography variant="body2" component="p" color="text" my={1} sx={{ lineHeight: 1.7 }} {...props} />,
  ul: (props) => <Box component="ul" sx={{ my: 0.5, pl: 3 }} {...props} />,
  ol: (props) => <Box component="ol" sx={{ my: 0.5, pl: 3 }} {...props} />,
  li: (props) => <Box component="li" sx={{ fontSize: "0.875rem", lineHeight: 1.7, my: 0.5 }} {...props} />,
  hr: () => <Divider sx={{ my: 2 }} />,
  strong: (props) => <Box component="strong" sx={{ fontWeight: 700 }} {...props} />,
  code: (props) => <Box component="code" sx={inlineCodeSx} {...props} />,
};

function AISummaryMarkdown({ children }) {
  const text = useMemo(() => cleanLatex(children), [children]);
  return (
    <MDBox sx={{ "& > :first-child": { mt: 0 } }}>
      <ReactMarkdown components={markdownComponents}>{text}</ReactMarkdown>
    </MDBox>
  );
}

function BaselineNeuralActivitySummary({ results }) {
  return results.map((result, index) => {
    const figure = result.Figure
      ? result.Figure.startsWith("data:image/")
        ? result.Figure
        : `data:image/png;base64,${result.Figure}`
      : null;

    return (
      <MDBox key={`${result.ChannelNames || "summary"}-${index}`} mb={3}>
        {(result.SessionStartTime || result.SessionEndTime) && (
          <MDTypography variant="h5" mb={0}>
            {[
              result.SessionStartTime && `${index+1}. Session Start: ${new Date(result.SessionStartTime*1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`,
              result.SessionEndTime && `till ${new Date(result.SessionEndTime*1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`,
            ].filter(Boolean).join(" ")}
          </MDTypography>
        )}
        {(result.TherapyString || result.SensingString) && (
          <MDTypography variant="h6" mb={1}>
            {[
              result.TherapyString && `Therapy: ${result.TherapyString}`,
              result.SensingString && `Sensing: ${result.SensingString}`,
            ].filter(Boolean).join(" | ")}
          </MDTypography>
        )}
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 2 }}>
          {figure && (
            <Box
              component="img"
              src={figure}
              alt={result.ChannelNames || `Neural activity summary ${index + 1}`}
              sx={{ display: "block", maxWidth: "100%", height: "auto", minWidth: 400 }}
            />
          )}
          {result.Message && (
            <Box sx={{ flex: "1 1 280px", minWidth: 0 }}>
              <AISummaryMarkdown>{result.Message}</AISummaryMarkdown>
            </Box>
          )}
        </Box>
      </MDBox>
    );
  });
}

function ChronicNeuralActivitySummary({ results }) {
  return results.map((result, index) => {
    const figure = result.Figure
      ? result.Figure.startsWith("data:image/")
        ? result.Figure
        : `data:image/png;base64,${result.Figure}`
      : null;

    return (
      <MDBox key={`${result.ChannelNames || "summary"}-${index}`} mb={3}>
        {(result.Contact || result.SessionEndTime) && (
          <MDTypography variant="h5" mb={0}>
            {[
              result.SessionStartTime && `${index+1}. Session Start: ${new Date(result.SessionStartTime*1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`,
              result.SessionEndTime && `till ${new Date(result.SessionEndTime*1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`,
            ].filter(Boolean).join(" ")}
          </MDTypography>
        )}
        {(result.TherapyString || result.SensingString) && (
          <MDTypography variant="h6" mb={1}>
            {[
              result.TherapyString && `Therapy: ${result.TherapyString}`,
              result.SensingString && `Sensing: ${result.SensingString}`,
            ].filter(Boolean).join(" | ")}
          </MDTypography>
        )}
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 2 }}>
          {figure && (
            <Box
              component="img"
              src={figure}
              alt={result.ChannelNames || `Neural activity summary ${index + 1}`}
              sx={{ display: "block", maxWidth: "100%", height: "auto", minWidth: 400 }}
            />
          )}
          {result.Message && (
            <Box sx={{ flex: "1 1 280px", minWidth: 0 }}>
              <AISummaryMarkdown>{result.Message}</AISummaryMarkdown>
            </Box>
          )}
        </Box>
      </MDBox>
    );
  });
}

export default function SessionSummary() {
  const navigate = useNavigate();
  const [controller, dispatch] = usePlatformContext();
  const { participant_uid } = useParams();

  const [alert, setAlert] = useState(null);
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState({
    therapy: "",
    baseline: [],
    chronic: [],
  });

  // Placeholder: replace with the real AI summary request.
  const QueryAISummary = async () => {
    setLoading(true);
    try {
        const therapySummary = await SessionController.query("/api/v2/queryTherapyHistory", { ParticipantId: participant_uid, RequestType: "RequestAISummary" });
        const surveySummary = await SessionController.query("/api/v2/queryNeuralActivitySummary", { ParticipantId: participant_uid, RequestType: "BaselineSurvey", TimezoneName: Intl.DateTimeFormat().resolvedOptions().timeZone });
        const chronicSummary = await SessionController.query("/api/v2/queryNeuralActivitySummary", { ParticipantId: participant_uid, RequestType: "ChronicTimeline", TimezoneName: Intl.DateTimeFormat().resolvedOptions().timeZone });
        setSummary((state) => ({
          ...state,
          therapy: therapySummary.data.message,
          chronic: chronicSummary.data,
          baseline: surveySummary.data,
        }));
    } catch (error) {
      console.error(error);
      setAlert(
        <MuiAlertDialog
          title="Error"
          message="Failed to generate AI summary."
          handleConfirm={() => setAlert(null)}
          handleClose={() => setAlert(null)}
        />
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <DatabaseLayout>
      {alert}
      <MDBox mt={2}>
        <MDBox mb={2}>
          <MDButton color="info" onClick={QueryAISummary} disabled={loading}>
            {loading ? "Generating..." : "Generate AI Summary"}
          </MDButton>
        </MDBox>
        <Card sx={{ mb: 2 }}>
          <MDBox p={3}>
            <MDTypography variant="h5" mb={1}>{"Therapy Summary"}</MDTypography>
            <AISummaryMarkdown>{summary.therapy}</AISummaryMarkdown>
          </MDBox>
        </Card>
        <Card sx={{ mb: 2 }}>
          <MDBox p={3}>
            <MDTypography variant="h5" mb={1}>{"Baseline Neural Activity Summary"}</MDTypography>
            <BaselineNeuralActivitySummary results={summary.baseline} />
          </MDBox>
        </Card>
        <Card sx={{ mb: 2 }}>
          <MDBox p={3}>
            <MDTypography variant="h5" mb={1}>{"Chronic Neural Activity Summary"}</MDTypography>
            <ChronicNeuralActivitySummary results={summary.chronic} />
          </MDBox>
        </Card>
      </MDBox>
    </DatabaseLayout>
  );
};

