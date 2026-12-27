/* jshint -W097 */
// jshint strict:true
/*jslint node: true */
/*jslint esversion: 6 */
'use strict';

var OpenSml = require('open-sml');
var ObisMeasurement = require('../ObisMeasurement');


//var regCompleteMsg = new RegExp('^.*(1b1b1b1b01010101.*1b1b1b1b.{8})');
var regCompleteMsg = /((1b1b1b1b01010101((?!1b1b1b1b.{8}).)*1b1b1b1b.{8}))/i;

var binaryStart = Buffer.from('1b1b1b1b01010101', 'hex');

function toText(data) {
    return Buffer.isBuffer(data) ? data.toString('latin1') : String(data); // one character per byte
}

// Returns the text after the given number of characters, whitespaces are not counted
function skipCharacters(text, count) {
    var idx = 0;
    while (count > 0 && idx < text.length) {
        if (!/\s/.test(text[idx])) count--;
        idx++;
    }
    return Buffer.from(text.substr(idx), 'latin1');
}

function findHexMessage(text) {
    var regMessage = text.replace(/\s+/g, '').match(regCompleteMsg);
    if (!regMessage) return null;
    return {hex: regMessage[1], rest: skipCharacters(text, regMessage.index + regMessage[1].length)};
}

function findBase64Message(text) {
    var regBlock = /[A-Za-z0-9+/_\-\s]+/g; // the padding ('=') ends a block
    var block;
    while ((block = regBlock.exec(text))) {
        var characters = block[0].replace(/\s+/g, '');
        var found = null;
        // 4 characters are 3 bytes and the data can start with any of them
        for (var offset = 0; offset < 4; offset++) {
            var regMessage = Buffer.from(characters.substr(offset), 'base64').toString('hex').match(regCompleteMsg);
            if (!regMessage || regMessage.index % 2) continue; // odd position = wrong offset
            // 6 hex digits (3 bytes) are 4 characters, the next message can start within them
            var end = offset + Math.floor((regMessage.index + regMessage[1].length) / 6) * 4;
            if (!found || end < found.end) found = {hex: regMessage[1], end: end};
        }
        if (found) return {hex: found.hex, rest: skipCharacters(text.substr(block.index), found.end)};
    }
    return null;
}

function SmlProtocol(options, storeCallback) {
    this.options = options;
    this.storeCallback = storeCallback;
}

/*
    Searches the first complete message in the received data
    hex = the message as hex string
    rest = the data after the message in the encoding of the received data, because the transport adds the next data to it
*/
SmlProtocol.prototype.findMessage = function findMessage(data) {
    switch (this.options.protocolSmlInputEncoding) {
        case 'ascii': // hex string
        case 'utf-8':
            return findHexMessage(toText(data));
        case 'base64':
            // binary data were also accepted with this setting up to version 4.0.0
            if (!Buffer.isBuffer(data) || !data.includes(binaryStart)) return findBase64Message(toText(data));
    }
    // binary data representation
    data = data.toString('hex');
    var regMessage = data.match(regCompleteMsg);
    if (!regMessage) return null;
    return {hex: regMessage[1], rest: Buffer.from(data.substr(regMessage.index + regMessage[1].length), 'hex')};
};

SmlProtocol.prototype.printableData = function printableData(data) {
    return this.options.protocolSmlInputEncoding ? toText(data) : data.toString('hex');
};

SmlProtocol.prototype.setTransportResetCallback = function setTransportResetCallback(callback) {
    this.transportResetCallback = callback;
};

SmlProtocol.prototype.checkMessageAfterBufferOverrun = function checkMessageAFterBufferOverrun() {
    return true;
};

SmlProtocol.prototype.initState = function initState() {
    //this.lastMessage = undefined; not used in this case, nothing to do because only handling full messages
};

SmlProtocol.prototype.isProcessComplete = function isProcessComplete() {
    return true; // Only receiving and one step, so nothing to do here
};

SmlProtocol.prototype.anotherQueryAvailable = function anotherQueryAvailable() {
    return false;
};

SmlProtocol.prototype.messagesToSend = function messagesToSend() {
    return 0; // we will not send out any messages
};

SmlProtocol.prototype.getNextMessage = function getNextMessage(commObj, callback) {
    callback('');
    return; // we will not send out any messages
};

SmlProtocol.prototype.checkMessage = function checkMessage(message) {
    var found = this.findMessage(message);
    if (this.options.debug === 2) this.options.logger('MATCH-RESULT MESSAGE: ' + JSON.stringify(this.printableData(message)) + ' -> ' + JSON.stringify(found && found.hex));
    return !!found;
};

SmlProtocol.prototype.handleMessage = function handleMessage(message) {
    var found = this.findMessage(message);
    if (!found) {
        this.callUserCallback(new Error('Message ' + this.printableData(message) + 'invalid'), null);
        return null;
    }

    var smlFile = new OpenSml.SmlFile();

    try {
        smlFile.parse(Buffer.from(found.hex, 'hex'));
    }
    catch (err) {
        smlFile = null;
        this.callUserCallback(new Error('Error while parsing SML message: ' + err + ': Message: ' + found.hex), null);
        return found.rest;
    }

    if (this.options.debug === 2) this.options.logger('SML MESSAGE: ' + smlFile.toString());

    var result = {};
    var crcCheck = true; // we ignore whole-Message CRC (smlFile.valid;) only check detail CRCs
    if (crcCheck) {
        for (var msg in smlFile.messages) {
            if (smlFile.messages[msg].getMessageTag() === OpenSml.Constants.GET_LIST_RESPONSE) {
                crcCheck &= smlFile.messages[msg].isValid();
                if (smlFile.messages[msg].isValid() || this.options.protocolSmlIgnoreInvalidCRC) {
                    var messageBody = smlFile.messages[msg].getMessageBody();
                    if (messageBody) {
                        Object.assign(result, this.prepareResult(messageBody.getValList()));
                    }
                }
            }
            else if (smlFile.messages[msg].getMessageTag() === OpenSml.Constants.GET_PROFILE_LIST_RESPONSE) {
                crcCheck &= smlFile.messages[msg].isValid();
                if (smlFile.messages[msg].isValid() || this.options.protocolSmlIgnoreInvalidCRC) {
                    var messageBody = smlFile.messages[msg].getMessageBody();
                    if (messageBody) {
                        Object.assign(result, this.prepareResult(messageBody.getPeriodList()));
                    }
                }
            }
    	}
    }
    if (Object.keys(result).length === 0) {
        if (!crcCheck && !this.options.protocolSmlIgnoreInvalidCRC) {
            smlFile = null;
            this.callUserCallback(new Error('Message CRC-Check invalid -> no data available'), null);
            return found.rest;
        }
    }
    else {
        if (!crcCheck && this.options.protocolSmlIgnoreInvalidCRC) {
            if (this.options.debug !== 0) this.options.logger('CRC MISMATCH IN SML MESSAGE IGNORED!');
        }

        if (this.options.debug === 2) this.options.logger('STORE DATA');
        if (typeof this.storeCallback === 'function') {
            this.storeCallback(null, result);
        }
        smlFile = null;
        return found.rest;
    }

    smlFile = null;
    return null; // ignore pot. other data in message ... we use the next message
};

SmlProtocol.prototype.callUserCallback = function callUserCallback(err, data) {
    if (err) {
        if (this.options.debug !== 0) this.options.logger(err);
    }
    if (typeof this.storeCallback === 'function') {
        this.storeCallback(err, data);
        if (err) {
            if (this.transportResetCallback) this.transportResetCallback();
        }
    }
    else if (err) {
        throw err;
    }
};

SmlProtocol.prototype.prepareResult = function prepareResult(list) {
    var result = {};
    for (var i = 0; i < list.getLength(); i++) {
        var entry = list.getListEntryAt(i);
        try {
            var obis = new ObisMeasurement(entry.getObjName());
            var value = entry.getValue();
            var unit = entry.getUnit();
            if (typeof value === 'number' && entry.getScaler()) {
                value *= Math.pow(10, entry.getScaler());
            }
            obis.addValue(value, unit);
            result[obis.idToString()] = obis;
        } catch (err) {
            if (this.options.debug !== 0) this.options.logger(`Ignore SML result entry because invalid: ${err.message}`);
        }
    }
    return result;
};

module.exports = SmlProtocol;
