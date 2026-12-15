import os, sys
import time
import pywt
import numpy as np
from scipy import signal
from scipy.ndimage import uniform_filter1d
from scipy.spatial.distance import jensenshannon

from BRAVO import wsgi
from Server import models

from modules import DataAnalysis, Database
from modules.MedtronicPercept import BrainSenseStream
from modules.utility import SignalProcessingUtility as SPU

MethodVersion = "1.1"

# Default Configs
DefaultConfig = {
    "StandardFilter": "No Filter",
    "NotchFilter": "No Filter",
    "WienerFilter": "No Filter",
    "CardiacFilter": "No Filter",
    "SpectrogramMethod": "Welch's Periodogram",
    "BaselineCorrection": "No Correction",
    "Normalization": "No Normalization",
    "SpectrogramParameters": {
        "Window": 1,
        "Overlap": 0.5,
        "FrequencyResolution": 0.5,
        "FrequencyRange": [0, 100]
    }
}

def find_peak(power):
    peaks = []
    peak_indexes = []
    for i in range(1, len(power)-1):
        if power[i] > power[i-1] and power[i] > power[i+1]:
            peaks.append(power[i])
            peak_indexes.append(i)
    return peaks, peak_indexes

def ComputeSpectralFeatures(Frequency, PSDs):
    SpectralFeatures = {
        "BetaPeakCount": 0, "BetaPeakFrequency": [], "BetaPeakPower": [], "NormalizedBetaPeakPower": [], "BetaPeakWidth": [],
        "AlphaPeakCount": 0, "AlphaPeakFrequency": [], "AlphaPeakPower": [], "NormalizedAlphaPeakPower": [], "AlphaPeakWidth": [],
        "AlphaPower": 0, "NormalizedAlphaPower": 0,
        "BetaPower": 0, "NormalizedBetaPower": 0,
        "ThetaPower": 0, "NormalizedThetaPower": 0,
        "DeltaPower": 0, "NormalizedDeltaPower": 0,
        "ReferencePower": 0,
        "NBGPeakCount": 0, "NBGammaFrequency": [], "NormalizedNBGammaPower": [], "NBGammaPower": [],
        "AperiodicExponent": 0, "AperiodicOffset": 0
    }

    # Compute Aperiodic Component
    AperiodicExponent = SPU.getAperiodicTrend(Frequency, PSDs.T, freq_range=(2,98))
    SpectralFeatures["AperiodicExponent"] = AperiodicExponent["Coefficients"][0]
    SpectralFeatures["AperiodicOffset"] = AperiodicExponent["Coefficients"][1]
    SpectralFeatures["ReferencePower"] = np.mean(PSDs[(Frequency >= 85) & (Frequency <= 95),:])

    # Alpha Power
    SpectralFeatures["NormalizedAlphaPower"] = np.mean(AperiodicExponent["MeanPSD"][(Frequency >= 8) & (Frequency <= 12)])
    SpectralFeatures["AlphaPower"] = np.mean(PSDs[(Frequency >= 8) & (Frequency <= 12),:])

    # Beta Power
    SpectralFeatures["NormalizedBetaPower"] = np.mean(AperiodicExponent["MeanPSD"][(Frequency >= 13) & (Frequency <= 30)])
    SpectralFeatures["BetaPower"] = np.mean(PSDs[(Frequency >= 13) & (Frequency <= 30),:])

    # Theta Power
    SpectralFeatures["NormalizedThetaPower"] = np.mean(AperiodicExponent["MeanPSD"][(Frequency >= 4) & (Frequency <= 8)])
    SpectralFeatures["ThetaPower"] = np.mean(PSDs[(Frequency >= 4) & (Frequency <= 8),:])

    # Delta Power
    SpectralFeatures["NormalizedDeltaPower"] = np.mean(AperiodicExponent["MeanPSD"][(Frequency >= 1) & (Frequency <= 4)])
    SpectralFeatures["DeltaPower"] = np.mean(PSDs[(Frequency >= 1) & (Frequency <= 4),:])

    # Beta Peak Detection
    peak_index, peak_params = signal.find_peaks(AperiodicExponent["MeanPSD"][(Frequency >= 5) & (Frequency <= 35)], 
                                                prominence=0.15, distance=4, width=(1, 16))

    MeanPSD = np.convolve(np.mean(PSDs, axis=1), np.ones(10)/10, mode='same')
    peak_powers, peak_index = find_peak(MeanPSD[(Frequency >= 5) & (Frequency <= 35)])

    for peak in peak_index:
        PeakIndex = np.where((Frequency >= 5) & (Frequency <= 35))[0][peak]
        if Frequency[PeakIndex] <= 12:
            #PeakWidth = int(peak_params["widths"][np.where(peak_index == peak)][0] / 2.0)
            PeakWidth = int(2)
            SpectralFeatures["AlphaPeakCount"] += 1
            SpectralFeatures["AlphaPeakFrequency"].append(Frequency[PeakIndex])
            SpectralFeatures["AlphaPeakPower"].append(np.mean(PSDs[PeakIndex - PeakWidth:PeakIndex + PeakWidth + 1,:]))
            SpectralFeatures["NormalizedAlphaPeakPower"].append(np.mean(AperiodicExponent["MeanPSD"][PeakIndex - PeakWidth:PeakIndex + PeakWidth + 1]))
            #SpectralFeatures["AlphaPeakWidth"].append(peak_params["widths"][np.where(peak_index == peak)][0])
            SpectralFeatures["AlphaPeakWidth"] = PeakWidth

        else:
            #PeakWidth = int(peak_params["widths"][np.where(peak_index == peak)][0] / 2.0)
            PeakWidth = int(2)
            SpectralFeatures["BetaPeakCount"] += 1
            SpectralFeatures["BetaPeakFrequency"].append(Frequency[PeakIndex])
            SpectralFeatures["BetaPeakPower"].append(np.mean(PSDs[PeakIndex - PeakWidth:PeakIndex + PeakWidth + 1,:]))
            SpectralFeatures["NormalizedBetaPeakPower"].append(np.mean(AperiodicExponent["MeanPSD"][PeakIndex - PeakWidth:PeakIndex + PeakWidth + 1]))
            #SpectralFeatures["BetaPeakWidth"].append(peak_params["widths"][np.where(peak_index == peak)][0])
            SpectralFeatures["BetaPeakWidth"] = PeakWidth

    for peak in AperiodicExponent["MaskPeriods"]:
        PeakIndex = Frequency[peak]
        if PeakIndex[0] > 35:
            SpectralFeatures["NBGPeakCount"] += 1
            SpectralFeatures["NBGammaFrequency"].append(np.mean(PeakIndex))
            SpectralFeatures["NBGammaPower"].append(np.mean(PSDs[(Frequency >= PeakIndex[0]) & (Frequency <= PeakIndex[1]),:]))
            SpectralFeatures["NormalizedNBGammaPower"].append(np.mean(AperiodicExponent["MeanPSD"][(Frequency >= PeakIndex[0]) & (Frequency <= PeakIndex[1])]))

    return SpectralFeatures

#models.Recording.objects.filter(type="SpectralFeatures", metadata__Version="1.0").delete()

while True:
    KnownParticipants = models.Participant.find_all()

    for participant in KnownParticipants:
        Recordings = models.Recording.find_all(source__owner=participant, type__in=["MedtronicBrainSenseSurvey", "MedtronicBaselineMontages"])
        for recording in Recordings:
            # TimeFrequencyAnalysis
            try:
                if not models.Recording.objects.filter(original=recording, type="TimeFrequencyAnalysis", metadata=DefaultConfig).exists():
                    Data = Database.loadSourceFile(recording.pointer, recording.hashed)
                    _ = DataAnalysis.handleTimeFrequencyAnalysis(Data, DefaultConfig, recording=recording)
                    print("Processed TimeFrequencyAnalysis for Recording:", recording.uid)
            except Exception as e:
                print("Error processing TimeFrequencyAnalysis for Recording:", recording.uid, "-", str(e))
                
        Recordings = models.Recording.find_all(original__in=Recordings, type="TimeFrequencyAnalysis", metadata=DefaultConfig)
        DBSDevices = models.DBSDevice.find_all(owner=participant)
        for recording in Recordings:
            # SpectralFeaturesEngineering
            if not models.Recording.objects.filter(original=recording.original, type="SpectralFeatures", metadata__Version=MethodVersion).exists():
                Data = Database.loadSourceFile(recording.pointer, recording.hashed)
                Device = DBSDevices.filter(uid=recording.source.metadata["Device"]).first()
                if not Device:
                    print("No DBS Device found for Recording:", recording.uid)
                    continue
                DBSDevice = Device.get_info()
                Electrodes = Device.electrodes.all()
                Metadata = {"ParticipantId": participant.uid, "Version": MethodVersion}
                for electrode in Electrodes:
                    if electrode.target.startswith("Left"):
                        Metadata["LeftTarget"] = electrode.target.split(" ")[1]
                    elif electrode.target.startswith("Right"):
                        Metadata["RightTarget"] = electrode.target.split(" ")[1]

                for i in range(len(Data["ChannelNames"])):
                    ChannelName = BrainSenseStream.reformatChannelName(Data["ChannelNames"][i], DBSDevice["Electrodes"])
                    Contact = ChannelName.split(" ")[-1]
                    hemisphere = ChannelName.split(" ")[0]
                    
                    PSDs = Data["Spectrum"][i]["Power"][:,~Data["Spectrum"][i]["Missing"]]
                    if PSDs.shape[1] == 0:
                        print("No valid PSDs for Channel:", ChannelName, "in Recording:", recording.uid)
                        continue

                    Frequency = Data["Spectrum"][i]["Frequency"]
                    ComputedFeatures = ComputeSpectralFeatures(Frequency, PSDs)
                    for key in ComputedFeatures:
                        Metadata[hemisphere + "_" + Contact + "_" + key] = ComputedFeatures[key]

                ProcessedData = models.Recording.create(recording.original, "SpectralFeatures")
                ProcessedData.metadata = Metadata
                ProcessedData.save()
                print("Processed SpectralFeatures for Recording:", recording.uid)

        print("Completed SpectralFeaturesEngineering for Participant:", participant.uid)
                
    time.sleep(60)
