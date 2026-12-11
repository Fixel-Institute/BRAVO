/**
=========================================================
* UF BRAVO Platform
=========================================================

* Copyright 2025 by Jackson Cagle, Fixel Institute
* The source code is made available under a Creative Common NonCommercial ShareAlike License (CC BY-NC-SA 4.0) (https://creativecommons.org/licenses/by-nc-sa/4.0/) 

 =========================================================

* The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
*/

import { useCallback, useState, useEffect, useMemo } from "react";
import { useResizeDetector } from 'react-resize-detector';

import LoadingProgress from "components/LoadingProgress";
import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import FormField from "components/MDInput/FormField";
import MDButton from "components/MDButton";
import { Autocomplete, Dialog, DialogContent, TextField, DialogActions, Grid, Menu, MenuItem } from "@mui/material";
import { createFilterOptions } from "@mui/material/Autocomplete";

import { AdapterMoment } from '@mui/x-date-pickers/AdapterMoment';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';

import analyzeDaytimeCyclicity from "./UltradianCyclicity";

import * as math from "mathjs"
import { PlotlyRenderManager } from "graphing-utility/Plotly";

import { usePlatformContext } from "context";
import { dictionary, dictionaryLookup } from "assets/translation";

const filter = createFilterOptions();

const isRenderableHeatmap = (x, y, z) => (
  Array.isArray(x)
  && Array.isArray(y)
  && Array.isArray(z)
  && x.length > 0
  && y.length > 0
  && z.length === y.length
  && z.every((row) => Array.isArray(row) && row.length === x.length)
);

const classifyHeatmap = (values, lower, upper) => values.map((row) => (
  row.map((value) => value === null ? 0 : (value < lower ? -1 : (value > upper ? 1 : 0)))
));

function MedtronicCircadianRhythm({dataToRender, annotations, timelineRange, circadianState, channelSelector, onSelection, activeChannel, figureTitle}) {
  const [controller, dispatch] = usePlatformContext();
  const { language } = controller;

  const [fig, setFig] = useState(null);
  const [currentWidth, setCurrentWidth] = useState(0);
  const [renderData, setRenderData] = useState(null);
  const [cacheData, setCacheData] = useState({});
  const [cyclicity, setCyclicity] = useState(null);
  const [activeDevice, setActiveDevice] = useState("");
  const [timerange, setTimerange] = useState({device: "", start: null, end: null});

  const getStimulationParameters = (therapyNote) => {
    if (!therapyNote) return "Unknown";
    if (!therapyNote.Stimulation) return "Unknown";

    if (therapyNote.Stimulation.length > 1) return "Interleaving";
    if (!therapyNote.Stimulation[0]) return "Unknown";

    let ContactString = therapyNote.Stimulation[0].Contact.sort((a, b) => a.localeCompare(b)).join("+").replace("E01-A+E01-B+E01-C", "E01").replace("E02-A+E02-B+E02-C", "E02");
    let FrequencyString = therapyNote.Stimulation[0].Frequency + " Hz";
    let PulseWidthString = therapyNote.Stimulation[0].Pulsewidth + " μs";
    return ContactString + " " + FrequencyString + " " + PulseWidthString;
  };

  const getSensingParameters = (therapyNote) => {
    if (!therapyNote) return "Unknown";
    if (!therapyNote.Adaptive) return "Unknown";

    let SensingString = "Unknown";
    if (therapyNote.Adaptive.RecordingConfiguration) {
      const Recordings = therapyNote.Adaptive.RecordingConfiguration.Config;
      if (Recordings.SensingSetup) {
        SensingString = Recordings.SensingSetup.FrequencyInHertz + " Hz";
      }
    }

    if (therapyNote.Adaptive.StimulationConfiguration) {
      if (therapyNote.Adaptive.StimulationConfiguration.Config) {
        if (therapyNote.Adaptive.StimulationConfiguration.Config.Bypass) {
          SensingString += " (Bypass)";
        }
      }
    }

    return SensingString;
  };

  const getTherapyName = (therapyNote) => {
    return getStimulationParameters(therapyNote) + " Sense: " + getSensingParameters(therapyNote);
  };

  useEffect(() => {
    const fig = new PlotlyRenderManager(figureTitle, language);
    setFig(fig);
  }, [figureTitle]);

  useEffect(() => {
    setTimerange({...timelineRange});
  }, [timelineRange])

  useEffect(() => {
    if (!fig) return;
    
    if (!fig.fresh) {
      fig.clearData();
    }

    let ax = fig.subplots(currentWidth === 1 ? 1 : 3, currentWidth === 0 ? 1 : 3, {sharex: false, sharey: false, colSpacing: 0.1, rowSpacing: 0.1});
    fig.setXlabel(`${dictionaryLookup(dictionary.FigureStandardText, "Time", language)} (${dictionaryLookup(dictionary.FigureStandardUnit, "Local", language)})`, {fontSize: 15}, ax[0]);
    fig.setYlabel(`${dictionaryLookup(dictionary.FigureStandardText, "Power", language)} (${dictionaryLookup(dictionary.FigureStandardUnit, "AU", language)})`, {fontSize: 15}, ax[0]);
    fig.setLayoutProps({
      bargap: 0.1,
      hovermode: "x",
      dragmode: onSelection ? "select" : "zoom",
    });

    fig.setYlabel("Event Count", {fontSize: 15}, ax[1]);
    fig.setAxisProps({
      title: {
        font: {
          color: "#FF0000"
        }
      },
      tickcolor:  "#FF0000",
      tickfont: {
        color: "#FF0000"
      },
      showgrid: false
    }, "y", ax[1]);

    fig.setAxisProps({
      tickformat: "%H:%M"
    }, "x", ax[0]);
    fig.setAxisProps({
      tickformat: "%H:%M"
    }, "x", ax[1]);
    fig.setAxisProps({
      type: "date",
      tickformat: "%H:%M"
    }, "x", ax[2]);
    fig.setAxisProps({type: "category"}, "y", ax[2]);


    if (!fig.fresh) {
      refreshRender();
    }

  }, [fig, currentWidth]);

  useEffect(() => {
    if (!fig) return;
    let graphSeries = [{
      type: "line", x: [], y: [], error_y: [],
      line_options: {
        linewidth: 2,
        color: "#000000",
        hovertemplate: `  %{y:.2f} ${dictionaryLookup(dictionary.FigureStandardUnit, "AU", language)}<extra></extra>`,
        showlegend: false
      }, 
      shade_options: {
        color: "#000000",
        alpha: 0.3,
        showlegend: false
      }, 
    }, {
      type: "scatter", x: [], y: [], error_y: [],
      options: {
        size: 3, alpha: 0.2,
        color: "#000000",
        hovertemplate: `  %{y:.2f} ${dictionaryLookup(dictionary.FigureStandardUnit, "AU", language)}<extra></extra>`,
        showlegend: false
      }
    }, {
      type: "line", x: [], y: [], error_y: [],
      line_options: {
        linewidth: 2,
        color: "#bb2b2b",
        hovertemplate: `  %{y:.2f} ${dictionaryLookup(dictionary.FigureStandardUnit, " mA", language)}<extra></extra>`,
        showlegend: false
      }, 
      shade_options: {
        color: "#bb2b2b",
        alpha: 0.3,
        showlegend: false
      }, 
    }, {
      type: "bar", x: [], y: [], options: {
        width: 600000,
        opacity: 0.3,
        facecolor: "#196ac7",
        showlegend: false,
      }
    }, {
      type: "histogram", x: [], options: {
        opacity: 1,
        xbins: {
          size: 5,
        },
        facecolor: "#000000",
        hovertemplate: `  %{x} ${dictionaryLookup(dictionary.FigureStandardUnit, "AU", language)}<extra></extra>`,
        showlegend: false,
      }
    }, {
      type: "threshold", x: [], y: [],
      options: {
        linewidth: 2,
        color: "#00942c",
        hovertemplate: `  25% Threshold: %{y:.2f} ${dictionaryLookup(dictionary.FigureStandardUnit, "AU", language)}<extra></extra>`,
        showlegend: false
      }
    }, {
      type: "threshold", x: [], y: [],
      options: {
        linewidth: 2,
        color: "#00942c",
        hovertemplate: `  75% Threshold: %{y:.2f} ${dictionaryLookup(dictionary.FigureStandardUnit, "AU", language)}<extra></extra>`,
        showlegend: false
      }
    }, {
      type: "threshold", x: [], y: [],
      options: {
        linewidth: 2,
        color: "#00942c",
        hovertemplate: `  50% Threshold: %{y:.2f} ${dictionaryLookup(dictionary.FigureStandardUnit, "AU", language)}<extra></extra>`,
        showlegend: false
      }
    }, {
      type: "surf",
      x: [], y: [], z: [],
      options: {
        zlim: [-1, 1],
        hovertemplate: `<extra></extra>`,
      }, 
    }];

    let timePeriods = [0,0];
    if (timerange.start) {
      timePeriods[0] = timerange.start.toDate().getTime() / 1000;
    }
    if (timerange.end) {
      timePeriods[1] = timerange.end.toDate().getTime() / 1000;
    }

    let xData = [], yData = [], events = [];
    let yStim = [];
    for (let i in dataToRender) {
      for (let j in dataToRender[i].ChannelNames) {
        if (dataToRender[i].Description[j].Bypass) continue;
        if (dataToRender[i].ChannelNames[j].endsWith(" LFP")) {
          const channelName = dataToRender[i].ChannelNames[j].replace(" LFP", "");
          const therapyName = channelName + " (" + getTherapyName(dataToRender[i].TherapyNote[j]) + ")";
          if (activeChannel == therapyName) {
            for (let k in dataToRender[i].ChannelNames) {
              if (dataToRender[i].ChannelNames[k] == dataToRender[i].ChannelNames[j].replace(" LFP", " Amplitude")) {
                yStim.push(...dataToRender[i].Data[k]);
              }
            }
            xData.push(...dataToRender[i].Time);
            yData.push(...dataToRender[i].Data[j]);
            events.push(...annotations.filter((a) => a.Date > dataToRender[i].Time[0] && a.Date < dataToRender[i].Time[dataToRender[i].Time.length-1]).map((a) => a.Date))
          } else if (activeChannel.startsWith("Time-based Assessment") && channelName === timerange.device) {
            for (let k in dataToRender[i].ChannelNames) {
              if (dataToRender[i].ChannelNames[k] == dataToRender[i].ChannelNames[j].replace(" LFP", " Amplitude")) {
                yStim.push(...dataToRender[i].Data[k].filter((a,k) => dataToRender[i].Time[k] > timePeriods[0] && dataToRender[i].Time[k] < timePeriods[1]));
              }
            }
            xData.push(...dataToRender[i].Time.filter((a) => a > timePeriods[0] && a < timePeriods[1]));
            yData.push(...dataToRender[i].Data[j].filter((a,k) => dataToRender[i].Time[k] > timePeriods[0] && dataToRender[i].Time[k] < timePeriods[1]));
          }
        }
      }
    }

    xData = xData.filter((a,i) => yData[i]);
    yStim = yStim.filter((a,i) => yData[i]);
    yData = yData.filter((a,i) => yData[i]);

    const timezoneOffset = new Date().getTimezoneOffset();
    xData = xData.map((a) => math.round(((a-timezoneOffset*60) % 86400) / 600) * 600000);
    events = events.map((a) => math.round(((a-timezoneOffset*60) % 86400) / 600) * 600000);
    const inRange = (time, ref, window) => {
      if (math.abs(time - ref) < window) return true; 
      if (math.abs(time+86400 - ref) < window) return true; 
      if (math.abs(time-86400 - ref) < window) return true; 
      return false
    }

    const dayIndex = xData.map((a) => 0);
    for (let i = 1; i < xData.length; i++) {
      if (xData[i] - xData[i-1] < 0) {
        dayIndex[i] = dayIndex[i-1]+1;
      } else {
        dayIndex[i] = dayIndex[i-1];
      }
    }

    graphSeries[8].y = Array.from(new Set(dayIndex)).map((a) => a);
    graphSeries[8].z = Array.from(new Set(dayIndex)).map((a) => []);

    // Thresholds
    let thresholdXData = [3600*10*1000, 3600*18*1000];
    let thresholdYData = yData.filter((a,t) => inRange(xData[t],3600*14*1000,3600*4*1000));
    if (thresholdYData.length > 5) {
      let thresholds = math.quantileSeq(thresholdYData, [0.25, 0.75, 0.5]);
      graphSeries[5].x = thresholdXData.map((a) => new Date(a+timezoneOffset*60000));
      graphSeries[5].y = [thresholds[0], thresholds[0]];
      graphSeries[6].x = thresholdXData.map((a) => new Date(a+timezoneOffset*60000));
      graphSeries[6].y = [thresholds[1], thresholds[1]];
      graphSeries[7].x = thresholdXData.map((a) => new Date(a+timezoneOffset*60000));
      graphSeries[7].y = [thresholds[2], thresholds[2]];
    }

    setCacheData({xData: xData.map((a) => a+timezoneOffset*60000), yData: yData, yStim: yStim});

    graphSeries[1].x = [...xData.map((a) => new Date(a + timezoneOffset*60000 + Math.random()*1000))];
    graphSeries[1].y = [...yData];
    
    const window = 1200000;
    const defaultTimeArray = new Array(145).fill(0).map((a,i) => i*600000);
    for (let i = 0; i < defaultTimeArray.length; i++) {
      graphSeries[0].x.push(new Date(defaultTimeArray[i]+timezoneOffset*60000));
      graphSeries[2].x.push(new Date(defaultTimeArray[i]+timezoneOffset*60000));
      graphSeries[8].x.push(new Date(defaultTimeArray[i]+timezoneOffset*60000));

      if (i == 0 || i == 144) {
        let windowedData = yData.filter((a,t) => inRange(xData[t],defaultTimeArray[0],window) || inRange(xData[t],defaultTimeArray[144],window));
        if (windowedData.length > 0) {
          graphSeries[0].y.push(math.median(windowedData));
          graphSeries[0].error_y.push(math.std(windowedData)/math.sqrt(windowedData.length)*2);
        } else {
          graphSeries[0].y.push(0);
          graphSeries[0].error_y.push(0);
        }

        windowedData = yStim.filter((a,t) => inRange(xData[t],defaultTimeArray[0],window) || inRange(xData[t],defaultTimeArray[144],window));
        if (windowedData.length > 0) {
          graphSeries[2].y.push(math.mean(windowedData));
          graphSeries[2].error_y.push(math.std(windowedData)/math.sqrt(windowedData.length)*2);
        } else {
          graphSeries[2].y.push(0);
          graphSeries[2].error_y.push(0);
        }
      } else {
        let windowedData = yData.filter((a,t) => inRange(xData[t],defaultTimeArray[i],window));
        if (windowedData.length > 0) {
          graphSeries[0].y.push(math.mean(windowedData));
          graphSeries[0].error_y.push(math.std(windowedData)/math.sqrt(windowedData.length)*2);
        } else {
          graphSeries[0].y.push(0);
          graphSeries[0].error_y.push(0);
        }
        
        windowedData = yStim.filter((a,t) => inRange(xData[t],defaultTimeArray[i],window));
        if (windowedData.length > 0) {
          graphSeries[2].y.push(math.mean(windowedData));
          graphSeries[2].error_y.push(math.std(windowedData)/math.sqrt(windowedData.length)*2);
        } else {
          graphSeries[2].y.push(0);
          graphSeries[2].error_y.push(0);
        }
      }

      graphSeries[3].x.push(new Date(defaultTimeArray[i]+timezoneOffset*60000));
      graphSeries[3].y.push(events.filter((a) => a == defaultTimeArray[i]).length);
    }

    graphSeries[4].x = yData;
    if (graphSeries[4].x.length > 0) {
      graphSeries[4].options.xbins.size = (math.quantileSeq(yData,0.95) - math.quantileSeq(yData,0.05)) > 2000 ? 20 : 5
    }

    graphSeries[8].values = graphSeries[8].z.map(() => []);
    for (let i = 0; i < graphSeries[8].values.length; i++) {
      for (let j = 0; j < graphSeries[8].x.length; j++) {
        let windowedData = yData.filter((a,t) => dayIndex[t] == i && inRange(xData[t],defaultTimeArray[j],window));
        graphSeries[8].values[i].push(windowedData.length > 0 ? math.mean(windowedData) : null);
      }
    }
    graphSeries[8].z = classifyHeatmap(graphSeries[8].values, graphSeries[5].y[0], graphSeries[6].y[0]);
    setRenderData(graphSeries);
  }, [fig, activeChannel, timerange, annotations, dataToRender, circadianState.amplitude]);

  const refreshRender = () => {
    const ax = fig.getAxes();
    const shapes = [5, 6].filter((i) => renderData[i].y.length > 0).map((i) => ({
      type: "line",
      xref: ax[0].xaxis, yref: ax[0].yaxis,
      x0: renderData[i].x[0], x1: renderData[i].x[1],
      y0: renderData[i].y[0], y1: renderData[i].y[0],
      line: {color: renderData[i].options.color, width: renderData[i].options.linewidth},
    }));
    fig.setLayoutProps({shapes});
    for (let i in renderData) {
      if (renderData[i].type === "line") {
        if (i == 0 || (i == 2 && !circadianState.eventCount)) {
          fig.shadedErrorBar(renderData[i].x, renderData[i].y, renderData[i].error_y, renderData[i].line_options, renderData[i].shade_options, ax[i==0 ? 0 : 1]);
        }
        if (i == 2) {
          fig.setYlim([math.min(renderData[i].y) - 0.1, math.max(renderData[i].y) + 0.1], ax[1]);
          fig.setYlabel("Stimulation Amplitude (mA)", {fontSize: 15}, ax[1]);
        }
      } else if (renderData[i].type === "scatter") {
        //fig.scatter(renderData[i].x, renderData[i].y, renderData[i].options, ax[0]);
        fig.setXlabel(`${dictionaryLookup(dictionary.FigureStandardText, "Time", language)} (${dictionaryLookup(dictionary.FigureStandardUnit, "Local", language)})`, {fontSize: 15}, ax[0]);
        fig.setYlabel(`${dictionaryLookup(dictionary.FigureStandardText, "Power", language)} (${dictionaryLookup(dictionary.FigureStandardUnit, "AU", language)})`, {fontSize: 15}, ax[0]);
        fig.setAxisProps({
          type: "date",
          tickformat: "%H:%M",
        }, "x", ax[0]);
      } else if (renderData[i].type === "threshold") {
        fig.plot(renderData[i].x, renderData[i].y, renderData[i].options, ax[0]);
      } else if (renderData[i].type === "surf"
        && isRenderableHeatmap(renderData[i].x, renderData[i].y, renderData[i].z)) {
        const caxis = fig.createColorAxis({
          colorscale: "Jet",
          colorbar: {y: (ax[2].ydomain[0]+ax[2].ydomain[1])/2, len: ax[2].ydomain[1]-ax[2].ydomain[0]},
          clim: [-1,1],
        });
        
        
        fig.surf(renderData[i].x, renderData[i].y, renderData[i].z, {...renderData[i].options,
          coloraxis: caxis
        }, ax[2]);
      }
    }
    
    fig.setAxisProps({
      title: {
        font: {
          color: "#FF0000"
        }
      },
      tickcolor:  "#FF0000",
      tickfont: {
        color: "#FF0000"
      },
      showgrid: false
    }, "y", ax[1]);
    fig.render({edits: {shapePosition: true}});
  }

  useEffect(() => {
    if (!fig) return;

    const onRelayout = (event) => {
      const changes = event.detail;
      if (changes.divName !== figureTitle) return;

      const shapeIndex = [0, 1].find((index) => (
        Object.keys(changes).some((key) => key.startsWith(`shapes[${index}].`))
      ));
      if (shapeIndex === undefined) return;

      setRenderData((previous) => {
        if (!previous || previous[5].y.length === 0 || previous[6].y.length === 0) return previous;
        const index = shapeIndex === 0 ? 5 : 6;
        const changedY = changes[`shapes[${shapeIndex}].y0`] ?? changes[`shapes[${shapeIndex}].y1`];
        const value = Number.isFinite(changedY) ? changedY : previous[index].y[0];
        const lower = shapeIndex === 0 ? Math.min(value, previous[6].y[0]) : previous[5].y[0];
        const upper = shapeIndex === 1 ? Math.max(value, previous[5].y[0]) : previous[6].y[0];
        const next = [...previous];
        next[index] = {...previous[index], y: [shapeIndex === 0 ? lower : upper, shapeIndex === 0 ? lower : upper]};
        next[8] = {...previous[8], z: classifyHeatmap(previous[8].values, lower, upper)};
        return next;
      });
    };

    document.addEventListener("PlotlyRelayout", onRelayout);
    return () => document.removeEventListener("PlotlyRelayout", onRelayout);
  }, [fig, figureTitle]);

  const plotly_onSelect = (e) => {
    if (onSelection && e) {
      const dateRange = e.range.x.map((a) => new Date(a).getTime());
      const allData = cacheData.xData.map((a, i) => ({
        x: a,
        y: cacheData.yData[i]
      })).filter((a,i) => {
        return (a.x >= dateRange[0] && a.x <= dateRange[1]);
      }).map((a) => a.y);
      onSelection(allData);
    }
  }

  useEffect(() => {
    if (!fig || !renderData) return;
    
    fig.traces = [];
    try {
      refreshRender();
    } catch (error) {
      console.log(error);
    }
    
    const ref = document.getElementById(figureTitle);
    if (ref) {
      ref.on("plotly_selected", plotly_onSelect);
      return () => {
        ref.removeListener("plotly_selected", plotly_onSelect);
      }
    };
  }, [fig, renderData, currentWidth, circadianState]);

  useEffect(() => {
    const heatmap = renderData?.[8];
    if (!heatmap || !isRenderableHeatmap(heatmap.x, heatmap.y, heatmap.z)) {
      setCyclicity(null);
      return;
    }

    const days = heatmap.z.map((row) => row.slice(0, 144));
    setCyclicity(analyzeDaytimeCyclicity(days));
  }, [renderData]);

  const onResize = useCallback(() => {
    if (!fig) return;

    const ref = document.getElementById(figureTitle);
    if (!ref) return;
    const {width, height} = ref.getBoundingClientRect();
    if (width < 1000 && currentWidth == 1) {
      setCurrentWidth(0);
    } else if (width >= 1000 && currentWidth == 0) {
      setCurrentWidth(1);
    }
    
    fig.refresh();
  }, [fig]);

  const {ref} = useResizeDetector({
    onResize: onResize,
    refreshMode: "debounce",
    refreshRate: 50,
    skipOnMount: false
  });

  return useMemo(() => (
    <MDBox display={"flex"} flexDirection={"column"}>
      {activeChannel === "Time-based Assessment" ? (
        <MDBox p={2}>
          <Autocomplete
            disableClearable
            value={timerange.device}
            options={channelSelector}
            onChange={(event, value) => setTimerange({...timerange, device: value})}
            renderInput={(params) => (
              <FormField
                {...params}
                label={"Channel Selector"}
                InputLabelProps={{ shrink: true }}
              />
            )}
          />
        </MDBox>
      ) : null}
      {activeChannel === "Time-based Assessment" ? (
      <MDBox p={2} display={"flex"} flexDirection={"row"}>
        <MDTypography variant={"p"} fontSize={20} pr={2}>
          {"From"}
        </MDTypography>
        <LocalizationProvider dateAdapter={AdapterMoment} adapterLocale={"us"}>
          <DatePicker
            label="Start Date"
            value={timerange.start}
            onChange={(newDate) => {
              setTimerange({...timerange, start: newDate});
            }}
            renderInput={(params) => <TextField {...params} />}
          />
        </LocalizationProvider>
        <MDTypography variant={"p"} fontSize={20} px={2}>
          {"To"}
        </MDTypography>
        <LocalizationProvider dateAdapter={AdapterMoment}>
          <DatePicker
            label="End Date"
            value={timerange.end}
            onChange={(newDate) => {
              setTimerange({...timerange, end: newDate});
            }}
            renderInput={(params) => <TextField {...params} />}
          />
        </LocalizationProvider>
      </MDBox>
      ) : null}
      <MDBox ref={ref} id={figureTitle} style={{marginTop: 5, marginBottom: 10, height: currentWidth === 1 ? 600 : 1500, width: "100%", display: ""}}/>
      {cyclicity ? (
        <MDBox px={2} pb={1} display={"flex"} flexDirection={"column"}>
          <MDTypography variant={"h6"} fontWeight={"bold"}>
            {"Daytime Ultradian Cyclicity"}
          </MDTypography>
          <MDTypography variant={"button"} fontWeight={"regular"} color={"text"}>
            {"Ultradian power ratio: "}
            <b>{cyclicity.ultradian_power_ratio.toFixed(2)}</b>
          </MDTypography>
          <MDTypography variant={"button"} fontWeight={"regular"} color={"text"}>
            {"Daytime ACF peak: "}
            <b>{cyclicity.daytime_acf_peak.toFixed(2)}</b>
            <i>{` (95% CI ${cyclicity.acf_peak_95ci[0].toFixed(2)} to ${cyclicity.acf_peak_95ci[1].toFixed(2)})`}</i>
          </MDTypography>
          <MDTypography variant={"button"} fontWeight={"regular"} color={"text"}>
            {"Estimated cycle: "}
            <b>{Number.isNaN(cyclicity.estimated_cycle_hours) ? "N/A" : `${cyclicity.estimated_cycle_hours.toFixed(1)} h`}</b>
          </MDTypography>
          <MDTypography variant={"button"} fontWeight={"bold"} color={cyclicity.is_daytime_cyclic ? "success" : "secondary"}>
            {cyclicity.is_daytime_cyclic ? "Daytime cyclic: Yes" : "Daytime cyclic: No"}
          </MDTypography>
        </MDBox>
      ) : null}
    </MDBox>
  ), [renderData, currentWidth, timerange, cyclicity]);
}

export default MedtronicCircadianRhythm;