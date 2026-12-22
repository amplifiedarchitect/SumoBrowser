--- Sumo (bug list C1): SumoRun is now SumoServe. A provider still carrying
--- the old default name shows the new one; a name the user chose stays.
UPDATE `providers` SET `name` = 'SumoServe'
WHERE `type` = 'sumo-run' AND `name` IN ('SumoRun', 'Sumo Run');
