/* jshint -W097 */// jshint strict:false
/*jslint node: true */
/*jshint expr: true*/
var expect = require('chai').expect;
var D0Protocol = require('../lib/protocols/D0Protocol');

describe('Test D0 Parsing', function() {

    it('Test Parsing', function () {
        var lastErr = null;
        var lastData = null;
        d0 = new D0Protocol({logger: console.log}, function(err, data) {
            lastErr = err;
            lastData = data;
        });

        var res = d0.prepareResult("F\u0019\u000e\u0019vff\u0019vu5j\r\n1-1:52.7.0(230.5*V)\r\n1-1:72.7.0(231.0*V)\r\n1-1:31.7.0(1.704*A)\r\n1-1:51.7.0(1.973*A)\r\n1-1:71.7.0(0.200*A)\r\n1-1:1.7.0(0.000*kW)\r\n1-1:2.7.0(0.076*kW)\r\n");
        console.log(JSON.stringify(res, null, 2));

        expect(Object.keys(res).length).to.be.equal(7);
        expect(res["1-1:52.7.0"]).to.be.an('object');
        expect(lastErr.message.indexOf('Error while parsing D0 content: ignore content before linebreak Error: Invalid Obis String')).to.not.equal(-1);
        expect(lastData).to.be.null;
    });

    it('Test energy of the last days (Elster AS1440)', function () {
        var errors = [];
        var d0 = new D0Protocol({debug: 0}, function(err) {
            errors.push(err);
        });

        var res = d0.prepareResult('1-1:1.9.0(00012.3*kWh)\r\n1-1:1D(00001.5*kWh)\r\n1-1:7D(00010.5*kWh)\r\n1-1:30D(00045.1*kWh)\r\n');

        expect(errors).to.be.empty;
        expect(Object.keys(res)).to.deep.equal(['1-1:1.9.0', '1-1:1D', '1-1:7D', '1-1:30D']);
        expect(res['1-1:30D'].getValue(0)).to.deep.equal({value: 45.1, unit: 'kWh'});
    });

    describe('Test identification message', function () {
        function handleSignOn(message) {
            var d0 = new D0Protocol({debug: 0}, function(err) {
                throw err;
            });
            d0.communicationState = 2; // request was sent
            if (!d0.checkMessage(Buffer.from(message))) return null;
            d0.handleMessage(Buffer.from(message));
            return d0;
        }

        it('accepts an identification with 26 characters', function () {
            var d0 = handleSignOn('/ABC5DEFGHIJKLMNOPQRSTUVWXY\r\n');
            expect(d0.deviceManufacturer).to.be.equal('ABC');
            expect(d0.deviceIdentification).to.be.equal('DEFGHIJKLMNOPQRSTUVWXY');
            expect(d0.commMode).to.be.equal('C');
        });

        it('accepts up to 32 characters', function () {
            expect(handleSignOn('/ABC5' + 'X'.repeat(28) + '\r\n').deviceIdentification).to.be.equal('X'.repeat(28));
            expect(handleSignOn('/ABC5' + 'X'.repeat(29) + '\r\n')).to.be.null;
        });

        it('does not accept the echo of a request with a long device address', function () {
            expect(handleSignOn('/?!\r\n')).to.be.null;
            expect(handleSignOn('/?1234567890123456789012345!\r\n')).to.be.null;
            expect(handleSignOn('/21234567890123456789012345!\r\n')).to.be.null; // protocolD0SignOnMessage = 2
        });

        it('does not accept a long data line which contains a slash', function () {
            expect(handleSignOn('0-0:96.13.1(ab/3031203631203831203938)\r\n')).to.be.null;
        });
    });
});
