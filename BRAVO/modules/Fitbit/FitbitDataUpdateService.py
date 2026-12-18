import os, sys
sys.path.append(os.getcwd())

from BRAVO import wsgi
from Server import models
from modules.Fitbit import DataManager, DataQuery
from modules.GoogleHealth import DataQuery as GoogleDataQuery

import datetime
import time
import numpy as np

while True:
    AllDevices = models.GoogleHealth.find_all()
    for device in AllDevices:
        Participant = device.owner
        GoogleDataQuery.refreshGoogleHealthData(device)
        
    AllDevices = models.FitbitDevice.find_all()
    for device in AllDevices:
        Participant = device.owner
        DataManager.refreshFitbitData(device)

    time.sleep(300)
