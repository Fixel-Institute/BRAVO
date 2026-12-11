""""""
"""
=========================================================
* UF BRAVO Platform
=========================================================

* Copyright 2025 by Jackson Cagle, Fixel Institute
* The source code is made available under Open Source GPL-3.0 License

 =========================================================

* The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
"""
"""
Therapy Query Module
===================================================
@author: Jackson Cagle, University of Florida
@email: jackson.cagle@neurology.ufl.edu
"""

import os
import re
from datetime import datetime
import copy
import numpy as np
import pandas as pd
import json
import uuid
from cryptography.fernet import Fernet

from Server import models

from openai import OpenAI
import json

if "GEMINI_API_KEY" in os.environ.keys() and os.environ.get("GEMINI_API_KEY") != "" and "GEMINI_API_URL" in os.environ.keys() and os.environ.get("GEMINI_API_URL") != "":
    ai_client = OpenAI(
        api_key=os.environ.get("GEMINI_API_KEY"),
        base_url=os.environ.get("GEMINI_API_URL")
    )
    ai_model = "gemini-3.5-flash-lite"
else:
    ai_client = OpenAI(
        api_key="local",
        base_url="http://localhost:8000/v1"
    )
    ai_model = "openai/gpt-oss-20b"

DATABASE_PATH = os.environ.get('DATASERVER_PATH')
HASH_KEY = os.environ.get('DATASERVER_HASHKEY')
key = os.environ.get('DATASERVER_ENCRYPTION')
secureEncoder = Fernet(key)

def queryTherapyHistory(Participant):
    """ Extract all therapy change logs in Percept related to a specific participant.

    This pipeline go through all therapy change logs and extract the time at which a group changes is made. 
    The pipeline will also extract the actual setting that the device is on before and after changes.

    Args:
    
    Returns:
      List of therapy group history ordered by time. 
    """

    TherapyModifications = []
    TherapyHistories = []
    TherapyDevices = []

    DBSDevices = models.DBSDevice.find_all(owner=Participant)
    DBSDeviceDict = {}
    for i in range(len(DBSDevices)):
        if not DBSDevices[i].serial_number in DBSDeviceDict.keys():
            DBSDeviceDict[DBSDevices[i].serial_number] = []
        DBSDeviceDict[DBSDevices[i].serial_number].append(DBSDevices[i])
        
    for key in DBSDeviceDict.keys():
        LeadCount = 0
        for i in range(len(DBSDeviceDict[key])):
            DeviceInfoTemp = DBSDeviceDict[key][i].get_info()
            if len(DeviceInfoTemp["Electrodes"]) > LeadCount:
                LeadCount = len(DeviceInfoTemp["Electrodes"])
                DeviceInfo = {**DeviceInfoTemp}

        if LeadCount == 0:
            DeviceInfo = {**DBSDeviceDict[key][0].get_info()}

        TherapyDevices.append(DeviceInfo)

        TherapyHistory = {
            "Device": DeviceInfo,
            "History": []
        }
        DeviceTherapyModification = {
            "Device": DeviceInfo,
            "History": []
        }

        for i in range(len(DBSDeviceDict[key])):
            device = DBSDeviceDict[key][i]
            SourceFiles = models.SourceFile.find_all(owner=Participant, metadata__contains={"Device": device.uid})
            TherapyHistory["History"].extend([i.get_info() for i in models.ElectricalTherapy.find_all(therapy__source__in=SourceFiles)])
            DeviceTherapyModification["History"].extend([i.get_info() for i in models.TherapyModification.find_all(source__in=SourceFiles)])

        DeviceTherapyModification["History"].sort(key=lambda x: x["Date"])
        TherapyHistory["History"] = [i for i in TherapyHistory["History"] if (i["Type"] in ["Pre-visit Therapy", "Post-visit Therapy", "Past Therapy"])]
        TherapyHistory["History"].sort(key=lambda x: x["Date"])
        TherapyHistories.append(TherapyHistory)
        
        LastTherapyChange = None
        VisitTimestamps = np.unique([i["Date"] for i in TherapyHistory["History"]])
        for i in range(len(VisitTimestamps)):
            LastTherapyChange = None
            Inserted = False
            for j in range(0, len(DeviceTherapyModification["History"])):
                if DeviceTherapyModification["History"][j]["Type"] == "TherapyChangeGroup":
                    if DeviceTherapyModification["History"][j]["Date"] > VisitTimestamps[i] and LastTherapyChange:
                        DeviceTherapyModification["History"].insert(j, {
                            "Id": uuid.uuid4().hex,
                            "Name": "",
                            "Type": "TherapyChangeGroup",
                            "Date": VisitTimestamps[i],
                            "Previous": LastTherapyChange,
                            "New": LastTherapyChange,
                        })
                        Inserted = True
                        break
                    LastTherapyChange = DeviceTherapyModification["History"][j]["New"]
            
            if not Inserted and LastTherapyChange:
                DeviceTherapyModification["History"].append({
                    "Id": uuid.uuid4().hex,
                    "Name": "",
                    "Type": "TherapyChangeGroup",
                    "Date": VisitTimestamps[i],
                    "Previous": LastTherapyChange,
                    "New": LastTherapyChange,
                })

        if LastTherapyChange:
            DeviceTherapyModification["History"].append({
                "Id": uuid.uuid4().hex,
                "Name": "",
                "Type": "TherapyChangeGroup",
                "Date": VisitTimestamps[-1],
                "Previous": LastTherapyChange,
                "New": LastTherapyChange,
            })
        
        TherapyModifications.append(DeviceTherapyModification)
    
    TherapyTimeline = createTherapyTimeline({
        "TherapyDevices": TherapyDevices,
        "TherapyModification": TherapyModifications, 
        "TherapyConfiguration": TherapyHistories
    })

    TherapyTimeline.sort(key=lambda x: x["Date"])
    for n in range(len(TherapyModifications)):
        TherapyModifications[n]["History"].sort(key=lambda x: x["Date"])
        for j in range(len(TherapyModifications[n]["History"])):
            if TherapyModifications[n]["History"][j]["Type"] == "TherapyChangeGroup":
                TherapyModifications[n]["History"][j]["Therapy"] = None
                for k in range(len(TherapyTimeline)):
                    if TherapyTimeline[k]["Date"] > TherapyModifications[n]["History"][j]["Date"] and not TherapyModifications[n]["History"][j]["Therapy"]:
                        for i in range(len(TherapyTimeline[k]["DefinedTherapies"])):
                            if TherapyTimeline[k]["DefinedTherapies"][i]["Device"]["Id"] == TherapyModifications[n]["Device"]["Id"]:
                                if TherapyTimeline[k]["DefinedTherapies"][i]["GroupId"] == TherapyModifications[n]["History"][j]["New"]:
                                    for therapyList in TherapyTimeline[k]["Therapies"]:
                                        if therapyList["GroupId"] == TherapyModifications[n]["History"][j]["New"]:
                                            for l in range(len(therapyList["Processed"])):
                                                if np.all(therapyList["Processed"][l]["TherapyIds"] == TherapyTimeline[k]["DefinedTherapies"][i]["Pre"]):
                                                    TherapyModifications[n]["History"][j]["Therapy"] = therapyList["Processed"][l]
                                                    break

    return {"TherapyModification": TherapyModifications, "TherapyDevices": TherapyDevices, "TherapyConfiguration": TherapyHistories, "TherapyTimeline": TherapyTimeline}

def queryTherapyHistoryMetadata(Participant):
    TherapyVisitDates = models.Therapy.find_all(source__owner=Participant, type__in=["Pre-visit Therapy", "Post-visit Therapy", "Past Therapy"]).values_list("date", "source__metadata__Device").distinct()
    TherapyVisitDates = [{"Date": i[0], "Device": i[1]} for i in TherapyVisitDates]
    DBSDevices = models.DBSDevice.find_all(owner=Participant)
    DBSDevices = [i.get_info() for i in DBSDevices]
    return {"TherapyVisitDates": TherapyVisitDates, "DBSDevices": DBSDevices}

def queryTherapyModification(Participant):
    DBSDevices = models.DBSDevice.find_all(owner=Participant)
    TherapyModifications = []
    for device in DBSDevices:
        SourceFiles = models.SourceFile.find_all(owner=Participant, metadata__contains={"Device": device.uid})
        TherapyModification = [{**i.get_info(), **{"Device": device.uid}} for i in models.TherapyModification.find_all(source__in=SourceFiles)]
        TherapyModifications.extend(TherapyModification)
    return TherapyModifications

def queryTherapyGroups(Participant):
    DBSDevices = models.DBSDevice.find_all(owner=Participant)
    TherapyGroups = []
    for device in DBSDevices:
        SourceFiles = models.SourceFile.find_all(owner=Participant, metadata__contains={"Device": device.uid})
        if len(SourceFiles) > 0:
            TherapyGroup = [{**i.get_info(), **{"Device": device.uid}} for i in models.ElectricalTherapy.find_all(therapy__source__in=SourceFiles)]
            TherapySources = np.unique([group["SourceId"] for group in TherapyGroup])
            TherapyGroupDates = np.unique([group["Date"] for group in TherapyGroup])
            TherapyGroupIds = np.unique([group["GroupId"] for group in TherapyGroup])
            TherapyTypes = ["Pre-visit Therapy", "Post-visit Therapy", "Past Therapy"]
            for SourceId in TherapySources:
                for GroupDate in TherapyGroupDates:
                    for GroupId in TherapyGroupIds:
                        for GroupType in TherapyTypes:
                            TherapyGroupSubset = sorted([group for group in TherapyGroup if group["GroupId"] == GroupId and group["Date"] == GroupDate and group["Type"] == GroupType and group["SourceId"] == SourceId], key=lambda x: x["Date"])
                            if len(TherapyGroupSubset) > 0:
                                if len(TherapyGroupSubset) > 1:
                                    for i in range(1, len(TherapyGroupSubset)):
                                        TherapyGroupSubset[0]["StimulationSettings"].extend(TherapyGroupSubset[i]["StimulationSettings"])
                                        TherapyGroupSubset[0]["AdaptiveSettings"].extend(TherapyGroupSubset[i]["AdaptiveSettings"])
                                TherapyGroups.append(TherapyGroupSubset[0])
    return TherapyGroups

def queryTherapyTimelineSummary(Participant):
    TherapyHistory = queryTherapyHistory(Participant)
    StartTherapy = TherapyHistory["TherapyTimeline"][0]["Date"]
    TherapyModifications = TherapyHistory["TherapyModification"]
    TherapyChangeGroups = []
    for n in range(len(TherapyModifications)):
        for i in range(len(TherapyHistory["TherapyModification"][n]["History"])-1):
            if TherapyHistory["TherapyModification"][n]["History"][i]["Type"] == "TherapyChangeGroup" and TherapyHistory["TherapyModification"][n]["History"][i]["Therapy"] is not None:
                TherapyChangeGroups.append(TherapyHistory["TherapyModification"][n]["History"][i])
    TherapyGroup = TherapyChangeGroupsToDataFrame(TherapyChangeGroups, StartTherapy)
    TherapyGroup = sorted(TherapyGroup, key=lambda x: x["DateSeconds"])

    UniqueTargets = []
    for n in range(len(TherapyGroup)):
        for i in range(len(TherapyGroup[n]["Targets"])):
            if not TherapyGroup[n]["Targets"][i] in UniqueTargets:
                UniqueTargets.append(TherapyGroup[n]["Targets"][i])

    SystemMessage = ""
    for target in UniqueTargets:
        SystemMessage += "The following JSON string describe a list of Therapy object for " + target + ": \n"
        GroupList = []
        for n in range(len(TherapyGroup)):
            for i in range(len(TherapyGroup[n]["TherapyList"])):
                if TherapyGroup[n]["TherapyList"][i]["Target"] == target:
                    Description = {
                        "Date": datetime.fromtimestamp(TherapyGroup[n]["DateSeconds"]).strftime("%Y-%m-%d %H:%M:%S"),
                        "TherapyType": TherapyGroup[n]["TherapyList"][i]["TherapyType"],
                        "Frequency": TherapyGroup[n]["TherapyList"][i]["Frequency"],
                        "PulseWidth": TherapyGroup[n]["TherapyList"][i]["PulseWidth"],
                        "Amplitude": TherapyGroup[n]["TherapyList"][i]["Amplitude"],
                    }
                    if not Description["TherapyType"] == "Interleaving":
                        Description["TherapyType"] = "Standard"
                    if Description["TherapyType"] == "Interleaving":
                        Description["Cycling"] = []
                        Description["Contact"] = []
                        for j in range(len(TherapyGroup[n]["TherapyList"][i]["Cycling"])):
                            if TherapyGroup[n]["TherapyList"][i]["Cycling"][j] == 1:
                                Description["Cycling"].append("Continuous")
                            else:
                                Description["Cycling"].append("Cycling Duty Cycle: " + str(TherapyGroup[n]["TherapyList"][i]["Cycling"][j]*100) + "%. Cycling Period: " + str(TherapyGroup[n]["TherapyList"][i]["CyclingPeriod"]) + " seconds")
                            Description["Contact"].append("Stimulation Contact: " + str(TherapyGroup[n]["TherapyList"][i]["Contact"][j]) + ". Return Contact: " + str(TherapyGroup[n]["TherapyList"][i]["ReturnContact"][j]))
                    else:
                        if TherapyGroup[n]["TherapyList"][i]["Cycling"] == 1:
                            Description["Cycling"] = "Continuous"
                        else:
                            Description["Cycling"] = "Cycling Duty Cycle: " + str(TherapyGroup[n]["TherapyList"][i]["Cycling"]*100) + "%. Cycling Period: " + str(TherapyGroup[n]["TherapyList"][i]["CyclingPeriod"]) + " seconds"
                        Description["Contact"] = "Stimulation Contact: " + str(TherapyGroup[n]["TherapyList"][i]["Contact"]) + ". Return Contact: " + str(TherapyGroup[n]["TherapyList"][i]["ReturnContact"])
                    GroupList.append(Description)
        SystemMessage += json.dumps(GroupList)
        SystemMessage += "\n\n"

    return SystemMessage

def parse_llm_response_to_json(llm_response: str) -> dict:
    """
    Parses an LLM response string containing a JSON block into a Python dict.
    Handles common LLM formatting patterns like markdown code fences and escaped newlines.
    
    Args:
        llm_response: Raw string output from an LLM.
    
    Returns:
        Parsed Python dictionary.
    
    Raises:
        ValueError: If no valid JSON can be extracted.
    """
    # Step 1: Unescape newlines and tabs if the response is a Python-escaped string
    text = llm_response.replace("\\n", "\n").replace("\\t", "\t")

    # Step 2: Strip markdown code fences (```json ... ``` or ``` ... ```)
    fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if fenced:
        text = fenced.group(1).strip()
    else:
        # Step 3: Fallback — extract the first {...} JSON object
        braces = re.search(r"\{[\s\S]*\}", text)
        if braces:
            text = braces.group(0).strip()

    # Step 4: Parse
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        raise ValueError(f"Failed to parse JSON from LLM response: {e}")

def createAgenticAIOverview(PreGroup, PostGroup):
    with open(os.path.join(os.path.dirname(__file__), "AgenticAI", "TherapyGroupComparison.md"), "r") as f:
        SYSTEM_PROMPT = f.read()

    AI_input_token = [
        {
            "role": "system",
            "content": SYSTEM_PROMPT,
        },
        {
            "role": "user",
            "content": f""" Pre-Visit Therapy:
                {json.dumps(PreGroup, indent=2)}

                Post-Visit Therapy:
                {json.dumps(PostGroup, indent=2)}
            """
        }
    ]

    cache = models.LLMCache.get_LLMCache(
        name="",
        type="TherapyGroupComparison",
        message=AI_input_token,
        metadata={
            "model": ai_model
        }
    )

    if not cache and ai_client:
        print(f"Regenerating Therapy Comparison Summary with {ai_model}...")
        try:
            response = ai_client.chat.completions.create(
                model=ai_model,
                messages=AI_input_token,
                temperature=0.1
            )
            summary = response.choices[0].message.content
            models.LLMCache.add_LLMCache(
                name="",
                type="TherapyGroupComparison",
                message=AI_input_token,
                response=summary,
                metadata={
                    "model": ai_model
                }
            )
        except Exception as e:
            print(f"Error occurred while processing the response: {e}")
            summary = "Error occurred while processing the response."
        return summary
    
    else:
        return cache.response if cache else "Error: No cache found and LLM API is not available."

def TherapyChangeGroupsToDataFrame(TherapyChangeGroups, StartTherapy):
    data = []
    for group in TherapyChangeGroups:
        group_data = {"Date": f"{(group['Date'] - StartTherapy) / 3600 / 24:.2f} Days after Therapy Start"}
        group_data["DateSeconds"] = group["Date"]
        group_data["Targets"] = [electrode["CustomName"] for electrode in group["Therapy"]["Device"]["Electrodes"]]
        group_data["TherapyList"] = []
        unique_therapy = []
        for i in range(len(group["Therapy"]["Electrodes"])):
            electrode = group["Therapy"]["Electrodes"][i]
            therapy = group["Therapy"]["Stimulation"][i]
            adaptive = group["Therapy"]["Adaptive"][i]
            therapyList = [item for item in therapy if item["Electrode"]["Target"] == electrode["Target"]]
            adaptiveList = [adaptive[j] for j in range(len(adaptive)) if therapy[j]["Electrode"]["Target"] == electrode["Target"]]
            therapyDetails = None
            if len(therapyList) == 1:
                hemisphere = therapyList[0]
                therapyDetails = {
                    "TherapyType": hemisphere["StimulationType"],
                    "Target": hemisphere["Electrode"]["CustomName"],
                    "Contact": "+".join(hemisphere["Contact"]),
                    "ReturnContact": "+".join(hemisphere["ReturnContact"]),
                    "Amplitude": hemisphere["Amplitude"],
                    "FractionalAmplitudes": hemisphere["FractionalAmplitudes"],
                    "PulseWidth": hemisphere["Pulsewidth"],
                    "Frequency": hemisphere["Frequency"],
                    "Cycling": hemisphere["Cycling"],
                    "CyclingPeriod": hemisphere["CyclingPeriod"],
                    "SensingFrequency": -1,
                    "SenseTarget": "Unknown"
                }

                if not adaptiveList[0]["RecordingConfiguration"]["Type"] == "Unknown":
                    therapyDetails["SensingFrequency"] = adaptiveList[0]["RecordingConfiguration"]["Config"]["SensingSetup"]["FrequencyInHertz"]
                    therapyDetails["SenseTarget"] = "Self"
                if "Bypass" in adaptiveList[0]["StimulationConfiguration"]["Config"].keys():
                    therapyDetails["SenseTarget"] = "Bypass"


            elif len(therapyList) == 2:
                therapyDetails = {
                    "TherapyType": therapyList[0]["StimulationType"],
                    "Target": therapyList[0]["Electrode"]["CustomName"],
                    "Contact": ["+".join(therapyList[j]["Contact"]) for j in range(len(therapyList))],
                    "ReturnContact": ["+".join(therapyList[j]["ReturnContact"]) for j in range(len(therapyList))],
                    "Amplitude": [therapyList[j]["Amplitude"] for j in range(len(therapyList))],
                    "FractionalAmplitudes": [therapyList[j]["FractionalAmplitudes"] for j in range(len(therapyList))],
                    "PulseWidth": [therapyList[j]["Pulsewidth"] for j in range(len(therapyList))],
                    "Frequency": [therapyList[j]["Frequency"] for j in range(len(therapyList))],
                    "Cycling": [therapyList[j]["Cycling"] for j in range(len(therapyList))],
                    "CyclingPeriod": [therapyList[j]["CyclingPeriod"] for j in range(len(therapyList))],
                }
            group_data["TherapyList"].append(therapyDetails)
        data.append(group_data)
    return data

def createAgenticAI_TherapyTimelineSummary(therapyTimelineString):
    AI_input_token = [
        {
            "role": "system",
            "content": "The user will be providing a JSON string that describes a list of therapy objects. "
                        "Your task is to analyze the therapy timeline and provide a concise summary of the therapy changes, "
                        "highlighting any significant modifications, trends, or patterns observed in the therapy history. "
                        "Focus on the key aspects of the therapy changes and provide insights that could be useful for understanding the participant's therapy progression. "
                        "Highlight any notable changes in the last 60 days of therapy changes. The summary should be clear, informative, and suitable for a clinical context.",
        },
        {
            "role": "user",
            "content": therapyTimelineString
        }
    ]

    cache = models.LLMCache.get_LLMCache(
        name="",
        type="TherapyTimelineSummary",
        message=AI_input_token,
        metadata={
            "model": ai_model
        }
    )

    if not cache and ai_client:
        print(f"Regenerating Therapy Timeline Summary with {ai_model}...")
        try:
            chat = ai_client.chat.completions.create(
                model=ai_model,
                messages=AI_input_token
            )
            response = chat.choices[0].message.content
            models.LLMCache.add_LLMCache(
                name="",
                type="TherapyTimelineSummary",
                message=AI_input_token,
                response=response,
                metadata={
                    "model": ai_model
                }
            )
        except Exception as e:
            print(f"Error occurred while processing the response: {e}")
            response = "Error occurred while processing the response."
        return response
    
    else:
        return cache.response if cache else "Error: No cache found and LLM API is not available."

def createTherapyTimeline(TherapyHistory):
    AllSessionDates = []
    AllTherapyGroups = []
    for i in range(len(TherapyHistory["TherapyConfiguration"])):
        TherapyHistory["TherapyConfiguration"][i]["History"].sort(key=lambda x: x["Date"])
        AllSessionDates.extend([history["Date"] for history in TherapyHistory["TherapyConfiguration"][i]["History"]])
        AllTherapyGroups.extend([history["GroupId"] for history in TherapyHistory["TherapyConfiguration"][i]["History"]])

    AllSessionDates.extend([device["Date"] for device in TherapyHistory["TherapyDevices"]])

    AllSessionDates = np.unique(AllSessionDates)
    AllSessionDates.sort()
    AllTherapyGroups = np.unique(AllTherapyGroups)
    AllTherapyGroups.sort()

    if len(AllSessionDates) == 0:
        return []
    
    SessionDates = [AllSessionDates[0]]

    for i in range(1, len(AllSessionDates)):
        if AllSessionDates[i] - SessionDates[-1] > 3600*12:
            SessionDates.append(AllSessionDates[i])

    if not SessionDates[-1] == AllSessionDates[-1]:
        SessionDates.append(AllSessionDates[-1])
    
    TherapyTimeline = []
    for n in range(len(SessionDates)):
        TimelineEntry = {"Date": SessionDates[n], "Therapies": []}

        KnownTherapyEntries = []
        for i in range(len(TherapyHistory["TherapyConfiguration"])):
            for history in TherapyHistory["TherapyConfiguration"][i]["History"]:
                if history["Date"] >= SessionDates[n] and history["Date"] < SessionDates[n] + 3600*12:
                    KnownTherapyEntries.append({**history, **{"Device": TherapyHistory["TherapyConfiguration"][i]["Device"]}})
        
        for id in AllTherapyGroups:
            GroupEntries = [history for history in KnownTherapyEntries if history["GroupId"] == id]
            GroupEntries.sort(key=lambda x: (x["Date"], x["Type"]))
            TimelineEntry["Therapies"].append({
                "GroupId": id,
                "GroupEntries": GroupEntries,
                "Processed": []
            })
        TherapyTimeline.append(TimelineEntry)
    
    for n in range(len(TherapyTimeline)):
        for device in TherapyHistory["TherapyDevices"]:
            for g in range(len(TherapyTimeline[n]["Therapies"])):
                GroupId = TherapyTimeline[n]["Therapies"][g]["GroupId"]
                AllTherapies = [TherapyTimeline[n]["Therapies"][g]["GroupEntries"][i] for i in range(len(TherapyTimeline[n]["Therapies"][g]["GroupEntries"])) if TherapyTimeline[n]["Therapies"][g]["GroupEntries"][i]["Device"]["Id"] == device["Id"]]

                for therapyType in ["Past Therapy", "Pre-visit Therapy", "Post-visit Therapy"]:
                    AvailableTherapies = [AllTherapies[i] for i in range(len(AllTherapies)) if AllTherapies[i]["Type"] == therapyType]
                    if len(AvailableTherapies) == 0:
                        continue
                    
                    UniqueDates = np.unique([AvailableTherapies[i]["Date"] for i in range(len(AvailableTherapies))])
                    for date in UniqueDates:
                        UniqueSources = np.unique([AvailableTherapies[i]["SourceId"] for i in range(len(AvailableTherapies)) if AvailableTherapies[i]["Date"] == date])
                        for source in UniqueSources:
                            UniqueSettings = [AvailableTherapies[i] for i in range(len(AvailableTherapies)) if AvailableTherapies[i]["Date"] == date and AvailableTherapies[i]["SourceId"] == source]
                            DefinedTherapy = {
                                "Device": device,
                                "Name": "",  "Type": therapyType,
                                "Date": date, "Timezone": "", "SourceId": source,
                                "GroupId": GroupId, "GroupName": "", "GroupType": "",
                                "TherapyLabel": "",
                                "Electrodes": [], "Stimulation": [], "Adaptive": [],
                                "TherapyIds": []
                            }

                            for electrode in device["Electrodes"]:
                                DefinedTherapy["Electrodes"].append(electrode)

                                KnownSettings = []
                                for therapy in UniqueSettings:
                                    for j in range(len(therapy["StimulationSettings"])):
                                        if therapy["StimulationSettings"][j]["Electrode"]["Hemisphere"] == electrode["Hemisphere"]:
                                            KnownSettings.append({**{"TherapyId": therapy["Id"], "Label": therapy["Label"], "Date": therapy["Date"]},**therapy["StimulationSettings"][j]})
                                DefinedTherapy["Stimulation"].append(KnownSettings)
                                DefinedTherapy["TherapyIds"].extend([therapy["TherapyId"] for therapy in KnownSettings])
                                for j in range(len(KnownSettings)):
                                    if KnownSettings[j]["Label"] != "":
                                        DefinedTherapy["TherapyLabel"] = KnownSettings[j]["Label"]

                                KnownSettings = []
                                for therapy in UniqueSettings:
                                    for j in range(len(therapy["StimulationSettings"])):
                                        if therapy["StimulationSettings"][j]["Electrode"]["Hemisphere"] == electrode["Hemisphere"]:
                                            DefinedTherapy["GroupType"] = therapy["GroupType"]
                                            KnownSettings.append({**{"TherapyId": therapy["Id"], "Label": therapy["Label"], "Date": therapy["Date"]},**therapy["AdaptiveSettings"][j]})
                                DefinedTherapy["Adaptive"].append(KnownSettings)
                                DefinedTherapy["TherapyIds"].extend([therapy["TherapyId"] for therapy in KnownSettings])

                            DefinedTherapy["TherapyIds"] = list(np.unique(DefinedTherapy["TherapyIds"]))
                            TherapyTimeline[n]["Therapies"][g]["Processed"].append(DefinedTherapy)
                        
    for n in range(len(TherapyTimeline)):
        TherapyTimeline[n]["DefinedTherapies"] = []
        for device in TherapyHistory["TherapyDevices"]:
            for g in range(len(TherapyTimeline[n]["Therapies"])):
                ProcessedTherapyList = [TherapyTimeline[n]["Therapies"][g]["Processed"][i] for i in range(len(TherapyTimeline[n]["Therapies"][g]["Processed"])) if TherapyTimeline[n]["Therapies"][g]["Processed"][i]["Device"]["Id"] == device["Id"]]
                ProcessedTherapyList.sort(key=lambda x: x["Date"])

                DefinedTherapy = {
                    "Device": device,
                    "Name": "",  "Type": "Defined Therapy",
                    "Date": TherapyTimeline[n]["Date"], "Timezone": "",
                    "GroupId": TherapyTimeline[n]["Therapies"][g]["GroupId"], "GroupName": "", "GroupType": "",
                    "Pre": [], "Post": [],
                }
                
                if len(ProcessedTherapyList) == 0:
                    #TherapyTimeline[n]["DefinedTherapies"].append(DefinedTherapy)
                    continue

                for i in range(len(ProcessedTherapyList)):
                    if ProcessedTherapyList[i]["TherapyLabel"] == "Pre-visit Preferred":
                        DefinedTherapy["Pre"] = ProcessedTherapyList[i]["TherapyIds"]

                if len(DefinedTherapy["Pre"]) == 0:
                    PreTherapy = [therapy for therapy in ProcessedTherapyList if therapy["Type"] in ["Pre-visit Therapy"]]
                    if len(PreTherapy) > 0:
                        DefinedTherapy["Pre"] = PreTherapy[0]["TherapyIds"]
                    else:
                        PreTherapy = [therapy for therapy in ProcessedTherapyList if therapy["Type"] in ["Pre-visit Therapy", "Past Therapy"]]
                        DefinedTherapy["Pre"] = PreTherapy[0]["TherapyIds"] if len(PreTherapy) > 0 else []

                for i in range(len(ProcessedTherapyList)):
                    if ProcessedTherapyList[i]["TherapyLabel"] == "Post-visit Preferred":
                        DefinedTherapy["Post"] = ProcessedTherapyList[i]["TherapyIds"]

                if len(DefinedTherapy["Post"]) == 0:
                    PostTherapy = [therapy for therapy in ProcessedTherapyList if therapy["Type"] in ["Post-visit Therapy"]]
                    DefinedTherapy["Post"] = PostTherapy[-1]["TherapyIds"] if len(PostTherapy) > 0 else []
                    
                TherapyTimeline[n]["DefinedTherapies"].append(DefinedTherapy)
    
    for device in TherapyHistory["TherapyDevices"]:
        SessionTimestamps = []
        for i in range(len(TherapyTimeline)):
            for j in range(len(TherapyTimeline[i]["DefinedTherapies"])):
                if TherapyTimeline[i]["DefinedTherapies"][j]["Device"]["Id"] == device["Id"]:
                    SessionTimestamps.append(TherapyTimeline[i]["Date"])
                    break
        SessionTimestamps.sort()

        for i in range(len(TherapyHistory["TherapyModification"])):
            if TherapyHistory["TherapyModification"][i]["Device"]["Id"] == device["Id"]:
                TherapyModification = [history for history in TherapyHistory["TherapyModification"][i]["History"] if history["Type"] == "TherapyChangeGroup"]
                TherapyModification.sort(key=lambda x: x["Date"])

                if len(TherapyModification) == 0:
                    continue

                for n in range(len(TherapyModification)-1):
                    if not (TherapyModification[n]["New"] == TherapyModification[n+1]["Previous"]):
                        TherapyModification[n]["EndDate"] = None
                    else:
                        TherapyModification[n]["EndDate"] = TherapyModification[n+1]["Date"]
                TherapyModification[-1]["EndDate"] = None

                for k in range(1, len(SessionTimestamps)):
                    DutyCycleCalculation = {}
                    for n in range(len(TherapyModification)-1):
                        if not TherapyModification[n]["New"] in DutyCycleCalculation.keys():
                            DutyCycleCalculation[TherapyModification[n]["New"]] = 0

                        if TherapyModification[n+1]["Date"] > SessionTimestamps[k-1] and TherapyModification[n]["Date"] < SessionTimestamps[k]:
                            if TherapyModification[n]["Date"] < SessionTimestamps[k-1]:
                                DutyCycleCalculation[TherapyModification[n]["New"]] += TherapyModification[n+1]["Date"] - SessionTimestamps[k-1]
                            else:
                                DutyCycleCalculation[TherapyModification[n]["New"]] += TherapyModification[n+1]["Date"] - TherapyModification[n]["Date"]

                            if TherapyModification[n+1]["Date"] > SessionTimestamps[k]:
                                DutyCycleCalculation[TherapyModification[n]["New"]] -= TherapyModification[n+1]["Date"] - SessionTimestamps[k]

                    TotalTime = np.sum([value for key, value in DutyCycleCalculation.items()])
                    if TotalTime == 0:
                        TotalTime = 1 # Prevent Division by Zero

                    for key in DutyCycleCalculation.keys():
                        if TotalTime > 0:
                            DutyCycleCalculation[key] = DutyCycleCalculation[key] / TotalTime
                        else:
                            DutyCycleCalculation[key] = 0

                        for j in range(len(TherapyTimeline)):
                            if TherapyTimeline[j]["Date"] == SessionTimestamps[k]:
                                for m in range(len(TherapyTimeline[j]["DefinedTherapies"])):
                                    if TherapyTimeline[j]["DefinedTherapies"][m]["Device"]["Id"] == device["Id"]:
                                        if TherapyTimeline[j]["DefinedTherapies"][m]["GroupId"] == key:
                                            TherapyTimeline[j]["DefinedTherapies"][m]["PercentUsage"] = DutyCycleCalculation[key]

    if len(TherapyTimeline) > 1:
        if TherapyTimeline[-1]["Date"] - TherapyTimeline[-2]["Date"] < 3600*12:
            TherapyTimeline[-1] = copy.deepcopy(TherapyTimeline[-2])

    return TherapyTimeline

def findSameSourceTherapy(source_uid, hemisphere, group, TherapyHistories):
    for history in TherapyHistories:
        for j in range(len(history["StimulationSettings"])):
            if history["SourceId"] == source_uid and history["GroupId"].startswith(group) and history["StimulationSettings"][j]["Electrode"]["Target"].startswith(hemisphere) and history["Type"] == "Pre-visit Therapy":
                return {
                    "Type": "Pre-visit Therapy",
                    "TherapyId": history["Id"],
                    "Date": history["Date"],
                    "Stimulation": history["StimulationSettings"][j],
                    "Adaptive": history["AdaptiveSettings"][j]
                }
    
    return None

def findClosestTherapy(timestamp, hemisphere, group, TherapyHistories):
    TherapyHistories.sort(key=lambda x: x["Date"])
    ClosestTherapy = {"Pre": None, "Post": None}
    for i in range(len(TherapyHistories)):
        for j in range(len(TherapyHistories[i]["StimulationSettings"])):
            if TherapyHistories[i]["StimulationSettings"][j]["Electrode"]["Target"].startswith(hemisphere):
                if TherapyHistories[i]["GroupId"].startswith(group):
                    if TherapyHistories[i]["Date"] >= timestamp:
                        if TherapyHistories[i]["Type"] == "Pre-visit Therapy":
                            if not ClosestTherapy["Post"]:
                                ClosestTherapy["Post"] = {
                                    "Type": "Pre-visit Therapy",
                                    "TherapyId": TherapyHistories[i]["Id"],
                                    "Date": TherapyHistories[i]["Date"],
                                    "Stimulation": TherapyHistories[i]["StimulationSettings"][j],
                                    "Adaptive": TherapyHistories[i]["AdaptiveSettings"][j]
                                }
                            elif TherapyHistories[i]["Date"] - ClosestTherapy["Post"]["Date"] < 3600*24 and ClosestTherapy["Post"]["Type"] == "Past Therapy":
                                ClosestTherapy["Post"] = {
                                    "Type": "Pre-visit Therapy",
                                    "TherapyId": TherapyHistories[i]["Id"],
                                    "Date": TherapyHistories[i]["Date"],
                                    "Stimulation": TherapyHistories[i]["StimulationSettings"][j],
                                    "Adaptive": TherapyHistories[i]["AdaptiveSettings"][j]
                                }
                                
                        elif TherapyHistories[i]["Type"] == "Past Therapy" and not ClosestTherapy["Post"]:
                            ClosestTherapy["Post"] = {
                                "Type": "Past Therapy",
                                "TherapyId": TherapyHistories[i]["Id"],
                                "Date": TherapyHistories[i]["Date"],
                                "Stimulation": TherapyHistories[i]["StimulationSettings"][j],
                                "Adaptive": TherapyHistories[i]["AdaptiveSettings"][j]
                            }

                    if TherapyHistories[i]["Date"] < timestamp:
                        if TherapyHistories[i]["Type"] == "Post-visit Therapy":
                            ClosestTherapy["Pre"] = {
                                "Type": "Post-visit Therapy",
                                "TherapyId": TherapyHistories[i]["Id"],
                                "Date": TherapyHistories[i]["Date"],
                                "Stimulation": TherapyHistories[i]["StimulationSettings"][j],
                                "Adaptive": TherapyHistories[i]["AdaptiveSettings"][j]
                            }
                        elif TherapyHistories[i]["Type"] == "Past Therapy" and ClosestTherapy["Pre"]:
                            if TherapyHistories[i]["Date"] > ClosestTherapy["Pre"]["Date"] + 3600*12:
                                ClosestTherapy["Pre"] = None
                                
    return ClosestTherapy

def queryElectrodeImpedances(participant):
    SourceFiles = models.SourceFile.find_all(owner=participant)
    ImpedanceRecordss = models.DBSEvent.find_all(type__endswith="Impedance", source__in=SourceFiles)
    ElectrodeImpedances = []
    for impedance in ImpedanceRecordss:
        Descriptor = impedance.get_info(data=True)
        ElectrodeImpedances.append(Descriptor)
    
    ElectrodeImpedances = sorted(ElectrodeImpedances, key=lambda x: x["Date"])
    
    DBSDevices = [device.get_info() for device in models.DBSDevice.find_all(owner=participant)]
    for impedance in ElectrodeImpedances:
        for device in DBSDevices:
            if len(impedance["Recording"]) > 0 and impedance["Recording"][0]["Device"] == device["Id"]:
                impedance["DeviceHeritage"] = device["Heritage"]

    return ElectrodeImpedances
    
def findClosestAdaptiveTherapy(timestamp, ClosestTherapy):
    # This is a new function based on SourceFile JSON ID
    if ClosestTherapy["Post"]:
        return ClosestTherapy["Post"]

    if not ClosestTherapy["Post"] and not ClosestTherapy["Pre"]:
        return None
    elif not ClosestTherapy["Post"]:
        return ClosestTherapy["Pre"] if ClosestTherapy["Pre"]["Adaptive"] else None
    elif not ClosestTherapy["Pre"]:
        return ClosestTherapy["Post"] if ClosestTherapy["Post"]["Adaptive"] else None
    else:
        if ClosestTherapy["Post"]["Date"] - timestamp < timestamp - ClosestTherapy["Pre"]["Date"]:
            if "SensingSetup" in ClosestTherapy["Post"]["Adaptive"]["RecordingConfiguration"]["Config"]:
                return ClosestTherapy["Post"]
            elif "SensingSetup" in ClosestTherapy["Pre"]["Adaptive"]["RecordingConfiguration"]["Config"]:
                return ClosestTherapy["Pre"]
            
        else:
            if "SensingSetup" in ClosestTherapy["Pre"]["Adaptive"]["RecordingConfiguration"]["Config"]:
                return ClosestTherapy["Pre"]
            elif "SensingSetup" in ClosestTherapy["Post"]["Adaptive"]["RecordingConfiguration"]["Config"]:
                return ClosestTherapy["Post"]
    return None

def checkDuplicate(device, electrode, therapy):
    AllTherapies = models.Therapy.find_all(source__metadata__contains={"Device": device.uid}, type=therapy["type"], date=therapy["date"])
    if len(AllTherapies) == 0:
        return False
    
    AllElectricalTherapy = models.ElectricalTherapy.find_all(group_type=therapy["group_type"], group_id=therapy["group_id"], stimulation_type=therapy["stimulation_type"], therapy__in=AllTherapies)
    if len(AllElectricalTherapy) == 0:
        return False

    for electrical_therapy in AllElectricalTherapy:
        AllTrue = True
        for i in range(len(therapy["stimulation_settings"])):
            setting = therapy["stimulation_settings"][i]
            if not electrical_therapy.stimulation_settings.filter(electrode=electrode, **{key: setting[key] for key in setting.keys() if key in ["contact", "return_contact", "amplitude", "amplitude_fraction", "amplitude_unit", "pulsewidth", "pulsewidth_unit", "frequency", "cycling", "cycling_period"]}).exists():
                AllTrue = False
        
        if AllTrue:
            return True
        
    return False
                