/**
=========================================================
* UF BRAVO Platform
=========================================================

* Copyright 2025 by Jackson Cagle, Fixel Institute
* The source code is made available under a Creative Common NonCommercial ShareAlike License (CC BY-NC-SA 4.0) (https://creativecommons.org/licenses/by-nc-sa/4.0/) 

 =========================================================

* The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
*/

import { useCallback, useEffect, useState, useMemo } from "react";
import { useParams } from "react-router-dom";
import { useResizeDetector } from 'react-resize-detector';
import ReactMarkdown from "react-markdown";

import { Autocomplete } from "@mui/material";

import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import FormField from "components/MDInput/FormField";

import colormap from "colormap";

import { PlotlyRenderManager } from "graphing-utility/Plotly";
import { formatSegmentString, matchArray } from "database/helper-function";

import { usePlatformContext } from "context";
import { dictionary, dictionaryLookup } from "assets/translation";
import { SessionController } from "database/session-control";
import LoadingProgress from "components/LoadingProgress";

function TherapyTimelineSummary({height, onTimeClick, rangeSlider, figureTitle}) {
  const { participant_uid } = useParams();

  const [controller, dispatch] = usePlatformContext();
  const { language } = controller;

  const [alert, setAlert] = useState(null);
  const [summaryText, setSummaryText] = useState("");
  const [therapyTarget, setTherapyTarget] = useState({active: "", options: []});
  const [parameterHistory, setParameterHistory] = useState([]);
  const [parameterToView, setParameterToView] = useState({active: "Contact", options: ["Contact", "Amplitude", "PulseWidth", "Frequency"]});

  const [fig, setFig] = useState(null);
  const [graphingData, setGraphingData] = useState(false);
  const [showDevice, setShowDevice] = useState([]);
  
  useEffect(() => {
    setAlert(<LoadingProgress />);
    SessionController.query("/api/v2/queryTherapyHistory", {
      ParticipantId: participant_uid,
      RequestType: "TherapyTimelineSummary"
    }).then((response) => {
      console.log(response.data);
      setParameterHistory(response.data.TherapyTimelineSummary);
      setSummaryText(response.data.AISummary);
      setTherapyTarget((state) => {
        const therapyTargets = [];
        for (let i in response.data.TherapyTimelineSummary) {
          for (let j in response.data.TherapyTimelineSummary[i].Targets) {
            if (!therapyTargets.includes(response.data.TherapyTimelineSummary[i].Targets[j])) {
              therapyTargets.push(response.data.TherapyTimelineSummary[i].Targets[j]);
            }
          }
        }
        return {
          active: therapyTargets[0],
          options: therapyTargets
        };
      });
      setAlert(null);
    }).catch((error) => {
      console.log("Error assigning therapy label:", error);
      SessionController.displayError(error, setAlert);
    });
  }, []);

  useEffect(() => {
    const fig = new PlotlyRenderManager(figureTitle, language);
    setFig(fig);
  }, [figureTitle]);

  useEffect(() => {
    if (!fig) return;
    
    if (!fig.fresh) {
      fig.clearData();
      fig.fresh = true;
    }
    
    fig.subplots(1, 1, {sharex: true, sharey: true});
    fig.setXlabel("Time", {fontSize: 15});
    fig.setAxisProps({
      zeroline: false
    }, "y");
    //fig.setTitle(dictionaryLookup(dictionary.TherapyHistory.Figure, "TherapyChangeLog", language));

    fig.setLegend({
      bgcolor: "transparent",
      xanchor: "left"
    })
    fig.setLayoutProps({
      hovermode: "x"
    });
  }, [fig]);

  const getContactString = (session) => {
    if (session.TherapyType == "Interleaving") {
      return session.Contact.map((a) => a.replaceAll("-","")).map((a, idx) => {
        if (session.ReturnContact[idx] == "CAN") {
          return "Monopolar " + a;
        };
        return "Bipolar " + a + "-" + session.ReturnContact[idx].replaceAll("-","");
      }).join(" Interleaving ");
    } else {
      if (session.ReturnContact == "CAN") {
        return "Monopolar " + session.Contact.replaceAll("-","");
      }
      return "Bipolar " + session.Contact.replaceAll("-","") + "-" + session.ReturnContact.replaceAll("-","");
    }
  }

  useEffect(() => {
    if (!fig || parameterHistory.length == 0) return;
    if (!therapyTarget.active) return;

    let graphingData = [];
    const therapyList = parameterHistory.sort((a, b) => a.DateSeconds - b.DateSeconds).map((a) => a.TherapyList.filter((b) => b.Target == therapyTarget.active).map((b) => ({...b, ContactString: getContactString(b), Date: a.DateSeconds}))).filter((a) => a.length > 0);

    if (parameterToView.active == "Contact") {
      let TherapyBlocks = [];
      for (let i = 0; i < therapyList.length-1; i++) {
        TherapyBlocks.push({
          label: therapyList[i][0].ContactString,
          start: therapyList[i][0].Date,
          end: therapyList[i+1][0].Date,
          solid: true
        });
      }

      graphingData.push({
        type: "block",
        therapyBlocks: TherapyBlocks
      });

    } else if (parameterToView.active == "Frequency") {
      let uniqueContactGroup = [];
      for (let i in therapyList) {
        if (!uniqueContactGroup.includes(therapyList[i][0].ContactString)) {
          uniqueContactGroup.push(therapyList[i][0].ContactString);
        }
      }
      uniqueContactGroup = uniqueContactGroup.sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'}));
      const colors = colormap({
        colormap: 'viridis',
        nshades: uniqueContactGroup.length < 9 ? 9 : uniqueContactGroup.length,
      })
      
      const xValues = [];
      const yValues = [];
      for (let i = 0; i < therapyList.length; i++) {
        xValues.push(new Date(therapyList[i][0].Date*1000));
        yValues.push(therapyList[i][0].Frequency.length ? therapyList[i][0].Frequency[0] : therapyList[i][0].Frequency);
        if (i == therapyList.length - 1 || therapyList[i+1][0].ContactString != therapyList[i][0].ContactString) {
          xValues.push(new Date(therapyList[ i == therapyList.length - 1 ? i : i+1][0].Date*1000));
          yValues.push(therapyList[i][0].Frequency);
          graphingData.push({
            type: "line",
            x: [...xValues],
            y: [...yValues],
            ylabel: "Frequency (Hz)",
            options: {
              name: therapyList[i][0].ContactString,
              mode: "lines+markers",
              line: {shape: "hv"},
              color: colors[uniqueContactGroup.indexOf(therapyList[i][0].ContactString)],
              hovertemplate: " " + therapyList[i][0].ContactString + "<br> %{y} Hz<br> Time: %{x}<extra></extra>",
              marker: {size: 10}
            }
          });
          xValues.length = 0;
          yValues.length = 0;
        }
      }
    } else if (parameterToView.active == "PulseWidth") {
      let uniqueContactGroup = [];
      for (let i in therapyList) {
        if (!uniqueContactGroup.includes(therapyList[i][0].ContactString)) {
          uniqueContactGroup.push(therapyList[i][0].ContactString);
        }
      }
      uniqueContactGroup = uniqueContactGroup.sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'}));
      const colors = colormap({
        colormap: 'viridis',
        nshades: uniqueContactGroup.length < 9 ? 9 : uniqueContactGroup.length,
      });
      
      const xValues = [];
      const yValues = [];
      for (let i = 0; i < therapyList.length; i++) {
        xValues.push(new Date(therapyList[i][0].Date*1000));
        yValues.push(therapyList[i][0].PulseWidth.length ? therapyList[i][0].PulseWidth[0] : therapyList[i][0].PulseWidth);
        if (i == therapyList.length - 1 || therapyList[i+1][0].ContactString != therapyList[i][0].ContactString) {
          xValues.push(new Date(therapyList[ i == therapyList.length - 1 ? i : i+1][0].Date*1000));
          yValues.push(therapyList[i][0].PulseWidth);
          graphingData.push({
            type: "line",
            x: [...xValues],
            y: [...yValues],
            ylabel: "Pulse Width (µs)",
            options: {
              name: therapyList[i][0].ContactString,
              mode: "lines+markers",
              line: {shape: "hv"},
              color: colors[uniqueContactGroup.indexOf(therapyList[i][0].ContactString)],
              hovertemplate: " " + therapyList[i][0].ContactString + "<br> %{y} µs<br> Time: %{x}<extra></extra>",
              marker: {size: 10}
            }
          });
          xValues.length = 0;
          yValues.length = 0;
        }
      }
    } else if (parameterToView.active == "Amplitude") {
      let uniqueContactGroup = [];
      for (let i in therapyList) {
        if (!uniqueContactGroup.includes(therapyList[i][0].ContactString)) {
          uniqueContactGroup.push(therapyList[i][0].ContactString);
        }
      }
      uniqueContactGroup = uniqueContactGroup.sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'}));
      const colors = colormap({
        colormap: 'viridis',
        nshades: uniqueContactGroup.length < 9 ? 9 : uniqueContactGroup.length,
      })
      
      const xValues = [];
      const yValues = [];
      for (let i = 0; i < therapyList.length; i++) {
        xValues.push(new Date(therapyList[i][0].Date*1000));
        yValues.push(therapyList[i][0].Amplitude.length ? therapyList[i][0].Amplitude[0] : therapyList[i][0].Amplitude);
        if (i == therapyList.length - 1 || therapyList[i+1][0].ContactString != therapyList[i][0].ContactString) {
          xValues.push(new Date(therapyList[ i == therapyList.length - 1 ? i : i+1][0].Date*1000));
          yValues.push(therapyList[i][0].Amplitude);
          graphingData.push({
            type: "line",
            x: [...xValues],
            y: [...yValues],
            ylabel: "Amplitude (mA)",
            options: {
              name: therapyList[i][0].ContactString,
              mode: "lines+markers",
              line: {shape: "hv"},
              color: colors[uniqueContactGroup.indexOf(therapyList[i][0].ContactString)],
              hovertemplate: " " + therapyList[i][0].ContactString + "<br> %{y} mA<br> Time: %{x}<extra></extra>",
              marker: {size: 10}
            }
          });
          xValues.length = 0;
          yValues.length = 0;
        }
      }
    }
    
    setGraphingData(graphingData);
  }, [fig, therapyTarget.active, parameterToView.active])

  const refreshRender = () => {
    for (let i in graphingData) {
      if (graphingData[i].type === "line") {
        fig.plot(graphingData[i].x, graphingData[i].y, graphingData[i].options);
        //fig.setYlim([-graphingData[i].ylim*1.1, graphingData[i].ylim*1.1]);
      }
    }
  }

  const setLayoutShape = (therapyBlock) => {
    let uniqueContactGroup = [];
    for (let i in therapyBlock) {
      if (!uniqueContactGroup.includes(therapyBlock[i].label)) {
        uniqueContactGroup.push(therapyBlock[i].label);
      }
    }
    uniqueContactGroup = uniqueContactGroup.sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'}));

    const colors = colormap({
      colormap: 'viridis',
      nshades: uniqueContactGroup.length < 9 ? 9 : uniqueContactGroup.length,
    })
    let shapeGroups = [];
    let xLim = [0,0];
    
    for (let i in therapyBlock) {
      if (therapyBlock[i].solid) {
        shapeGroups.push({
          type: "rect",
          xref: 'x',
          x0: new Date(therapyBlock[i].start*1000),
          x1: new Date(therapyBlock[i].end*1000),
          y0: uniqueContactGroup.indexOf(therapyBlock[i].label) - 0.3,
          y1: uniqueContactGroup.indexOf(therapyBlock[i].label) + 0.3,
          line: { color: "#000000", width: 2 },
          fillcolor: colors[uniqueContactGroup.indexOf(therapyBlock[i].label)],
          opacity: 0.6
        });
      }
      if (xLim[0] == 0 || xLim[0] > therapyBlock[i].start) xLim[0] = therapyBlock[i].start;
      if (xLim[1] == 0 || xLim[1] < therapyBlock[i].end) xLim[1] = therapyBlock[i].end;
    }

    return {xLim, shapeGroups, uniqueContactGroup};
  }

  // Refresh Left Figure if Data Changed
  useEffect(() => {
    if (!graphingData) return;
    
    fig.traces = [];
    //refreshRender();

    if (graphingData.length > 0 && graphingData[0].type === "line") {
      delete fig.layout.margin;
      delete fig.layout.yaxis.range;
      delete fig.layout.yaxis.tickvals;
      delete fig.layout.yaxis.ticktext;
      delete fig.layout.xaxis.range;

      fig.setLayoutProps({ hovermode: "x", hoverdistance: 1,
        yaxis: {
          automargin: true,
          autorange: true,
          tickmode: "auto"
        },
        shapes: [],
        xaxis: {
          type: "date",
          autorange: true,
          rangeselector: {
            buttons: [
              { step: "year", count: 1, label: "1 Year" },
              { step: "month", count: 1, label: "1 Month" },
              { step: "day", count: 7, label: "1 Week" },
            ]
          },
        }
      });

      for (let i in graphingData) {
        if (graphingData[i].type === "line") {
          fig.plot(graphingData[i].x, graphingData[i].y, graphingData[i].options);
        } 
      }
      fig.setYlabel(graphingData[0].ylabel);

    } else if (graphingData[0].type === "block") {
      for (let i in graphingData) {
        const {xLim, shapeGroups, uniqueContactGroup} = setLayoutShape(graphingData[i].therapyBlocks);
        fig.setLayoutProps({ hovermode: "x", hoverdistance: 1,
          margin: {
            l: 180
          },
          yaxis: {
            automargin: true
          },
          shapes: shapeGroups,
          xaxis: {
            type: "date",
            rangeselector: {
              buttons: [
                { step: "year", count: 1, label: "1 Year" },
                { step: "month", count: 1, label: "1 Month" },
                { step: "day", count: 7, label: "1 Week" },
              ]
            },
          }
        });
        fig.setYlabel("");
        fig.setYlim([-0.5, uniqueContactGroup.length-0.5]);
        fig.setXlim([new Date(xLim[0]*1000), new Date(xLim[1]*1000)]);
        fig.setTickValue(uniqueContactGroup.map((value, index) => index), "y");
        fig.setTickLabel(uniqueContactGroup.map((value, index) => value), "y");
      }
    }

    fig.render();

    const ref = document.getElementById(figureTitle);
    if (ref) {
      ref.addEventListener("click", fig.onClick);
      document.addEventListener("PlotlyClick", onClick);
      return () => {
        ref.removeEventListener("click", fig.onClick);
        document.removeEventListener("PlotlyClick", onClick);
      }
    };
    
  }, [parameterHistory, graphingData, showDevice, language]);

  var updateTimeout = null;
  var singleClicked = false;
  const onClick = (evt) => {
    if (singleClicked) {
      singleClicked = false;
      clearTimeout(updateTimeout);
    } else {
      singleClicked = true;
      updateTimeout = setTimeout(function() {
        plotly_onClick(evt);
        singleClicked = false
      }, 200);
    }
  };

  const plotly_onClick = (evt) => {
    const timeClicked = new Date(evt.detail.x).getTime()/1000;
    let TherapyId = "";
    let lastGroupTime = 0;
    for (let i in parameterHistory.TherapyModification) {
      if (!showDevice.includes(parameterHistory.TherapyModification[i].Device.Id)) continue;

      for (let j in parameterHistory.TherapyModification[i].History) {
        if (parameterHistory.TherapyModification[i].History[j].Date < timeClicked) {
          if (parameterHistory.TherapyModification[i].History[j].Date > lastGroupTime) {
            lastGroupTime = parameterHistory.TherapyModification[i].History[j].Date;
            TherapyId = parameterHistory.TherapyModification[i].History[j].New;
          }
        }
      }
    }
    onTimeClick(timeClicked, TherapyId);
  }

  const onResize = useCallback(() => {
    if (!fig) return;

    fig.refresh();
  }, [fig]);

  const {ref} = useResizeDetector({
    onResize: onResize,
    refreshMode: "debounce",
    refreshRate: 50,
    skipOnMount: false
  });

  return useMemo(() => (
    <MDBox>
      {alert}
      <MDBox sx={{ paddingBottom: 2, width: "100%" }}>
        <ReactMarkdown>
          {summaryText || ""}
        </ReactMarkdown>
      </MDBox>
      <MDBox sx={{ paddingBottom: 1, width: "100%" }}>
        <MDTypography variant="h6" fontWeight="medium">
          {"Set Active Therapy Target and Parameter to View"}
        </MDTypography>
      </MDBox>
      <MDBox sx={{ paddingBottom: 2, width: "100%", display: "flex", flexDirection: "row", gap: 10 }}>
        <Autocomplete
          disableClearable fullWidth
          value={therapyTarget.active}
          options={therapyTarget.options}
          onChange={(event, newValue) => {
            setTherapyTarget((state) => ({ ...state, active: newValue }));
          }}
          renderInput={(params) => (
            <FormField
              {...params}
              label={"Therapy Target to View"}
              InputLabelProps={{ shrink: true }}
            />
          )}
        />
      </MDBox>
      <MDBox sx={{ paddingBottom: 2, width: "100%", display: "flex", flexDirection: "row", gap: 10 }}>
        <Autocomplete
          disableClearable fullWidth
          value={parameterToView.active}
          options={parameterToView.options}
          onChange={(event, newValue) => {
            setParameterToView((state) => ({ ...state, active: newValue }));
          }}
          renderInput={(params) => (
            <FormField
              {...params}
              label={"Parameter to View"}
              InputLabelProps={{ shrink: true }}
            />
          )}
        />
      </MDBox>
      <MDBox ref={ref} id={figureTitle} style={{marginTop: 5, marginBottom: 10, height: height, width: "100%", display: ""}}/>
    </MDBox>
  ), [alert, ref, showDevice, parameterHistory, summaryText, figureTitle, height, therapyTarget, parameterToView]);
}

export default TherapyTimelineSummary;