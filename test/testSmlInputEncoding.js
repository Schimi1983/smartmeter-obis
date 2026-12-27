/* jshint -W097 */// jshint strict:false
/*jslint node: true */
/*jshint expr: true*/
var expect = require('chai').expect;
var SmlProtocol = require('../lib/protocols/SmlProtocol');

var smlHex = '1b1b1b1b01010101760700190b4cbead6200620072630101760101070019063f3f8f0b0901454d48000041f045010163662d00760700190b4cbeae620062007263070177010b0901454d48000041f045070100620affff72620165063f2f357777078181c78203ff0101010104454d480177070100000009ff010101010b0901454d48000041f0450177070100010800ff6400018201621e52ff560009247a550177070100010801ff0101621e52ff560009247a550177070100010802ff0101621e52ff5600000000000177070100100700ff0101621b52ff55000016030177078181c78205ff0172620165063f2f3501018302e77ef33ea97bb6bba9bfa4fbd8b9f2ede51207b15acf6b98a237c21ca4982ee3ce18efe8438f1deba9d5c40eb68ae8f201010163574a00760700190b4cbeb16200620072630201710163d658000000001b1b1b1b1a03e566';
var smlMessage = Buffer.from(smlHex, 'hex');
var MESSAGES = 4;

describe('Test SmlProtocol input encodings', function() {

    // Handles the data like the transports: received data are added to the rest of the last message
    function readData(encoding, data, chunkSize) {
        var values = [];
        var protocol = new SmlProtocol({debug: 0, protocolSmlInputEncoding: encoding}, function(err, obisResult) {
            expect(err).to.be.null;
            values.push(obisResult['1-0:1.8.1*255'].valueToString());
        });
        var buffer = Buffer.alloc(0);
        for (var i = 0; i < data.length; i += chunkSize) {
            buffer = Buffer.concat([buffer, data.slice(i, i + chunkSize)]);
            while (buffer.length > 0 && protocol.checkMessage(buffer)) {
                buffer = protocol.handleMessage(buffer) || Buffer.alloc(0);
            }
        }
        return values;
    }

    function repeat(data) {
        return Buffer.concat(new Array(MESSAGES).fill(Buffer.from(data)));
    }

    function wrap(text, length) {
        return text.replace(new RegExp('(.{' + length + '})', 'g'), '$1\r\n') + '\r\n';
    }

    var smlBase64 = smlMessage.toString('base64');
    var tests = [
        {name: 'binary', encoding: '', data: repeat(smlMessage)},
        {name: 'ascii', encoding: 'ascii', data: repeat(smlHex)},
        {name: 'ascii with line breaks', encoding: 'ascii', data: repeat(smlHex + '\r\n')},
        {name: 'ascii with line breaks inside the message', encoding: 'ascii', data: repeat(wrap(smlHex, 60))},
        {name: 'utf-8', encoding: 'utf-8', data: repeat(smlHex)},
        {name: 'base64 for each message', encoding: 'base64', data: repeat(smlBase64)},
        {name: 'base64 without padding', encoding: 'base64', data: repeat(smlBase64.replace(/=/g, '') + '\r\n')},
        {name: 'base64 with 76 characters per line', encoding: 'base64', data: repeat(wrap(smlBase64, 76))},
        {name: 'base64 with 50 characters per line', encoding: 'base64', data: repeat(wrap(smlBase64, 50))},
        {name: 'base64 for the whole data', encoding: 'base64', data: Buffer.from(repeat(smlMessage).toString('base64'))},
        {name: 'binary data with the setting base64', encoding: 'base64', data: repeat(smlMessage)}
    ];

    tests.forEach(function (test) {
        it('reads all messages: ' + test.name, function () {
            [1, 50, 333, test.data.length].forEach(function (chunkSize) {
                expect(readData(test.encoding, test.data, chunkSize)).to.deep.equal(new Array(MESSAGES).fill('15338.5557 kWh'));
            });
        });
    });

    it('finds the next message when base64 data start in the middle of a message', function () {
        var data = Buffer.from(repeat(smlMessage).toString('base64'));
        for (var start = 1; start <= 8; start++) {
            [1, 50, data.length].forEach(function (chunkSize) {
                expect(readData('base64', data.slice(start), chunkSize)).to.deep.equal(new Array(MESSAGES - 1).fill('15338.5557 kWh'));
            });
        }
    });

    it('finds the next message when a base64 character gets lost', function () {
        var data = Buffer.from(repeat(smlMessage).toString('base64'));
        var position = Math.floor(data.length / MESSAGES * 1.5); // in the second message
        var errors = 0;
        var values = 0;
        var protocol = new SmlProtocol({debug: 0, protocolSmlInputEncoding: 'base64'}, function(err) {
            if (err) errors++; else values++;
        });
        var buffer = Buffer.concat([data.slice(0, position), data.slice(position + 1)]);
        while (buffer.length > 0 && protocol.checkMessage(buffer)) {
            buffer = protocol.handleMessage(buffer);
        }
        expect(values).to.be.equal(MESSAGES - 1);
        expect(errors).to.be.at.most(1);
    });

    it('accepts the data also as string', function () {
        ['ascii', 'utf-8', 'base64'].forEach(function (encoding) {
            var received = 0;
            var protocol = new SmlProtocol({debug: 0, protocolSmlInputEncoding: encoding}, function(err) {
                expect(err).to.be.null;
                received++;
            });
            var data = encoding === 'base64' ? smlBase64 : smlHex;
            expect(protocol.checkMessage(data)).to.be.ok;
            protocol.handleMessage(data);
            expect(received).to.be.equal(1);
        });
    });
});
