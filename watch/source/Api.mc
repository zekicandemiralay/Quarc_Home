import Toybox.Application;
import Toybox.Communications;
import Toybox.Lang;

// All talk with the Quarc Home service (server.mjs in QuarcNet/Quarc_Home).
// A fixed shared token (Secrets.TOKEN) stands in for pairing.
module Api {

    function get(path, callback) as Void {
        request(Communications.HTTP_REQUEST_METHOD_GET, path, null, callback);
    }

    function post(path, body, callback) as Void {
        request(Communications.HTTP_REQUEST_METHOD_POST, path, body, callback);
    }

    // Returns at once; the answer arrives later as callback(code, data).
    function request(verb, path, body, callback) as Void {
        var headers = { "Authorization" => "Bearer " + Secrets.TOKEN };
        if (verb == Communications.HTTP_REQUEST_METHOD_POST) {
            headers.put("Content-Type", Communications.REQUEST_CONTENT_TYPE_JSON);
        }
        Communications.makeWebRequest(
            Config.SERVER_URL + "/api/home/" + path,
            body,
            {
                :method => verb,
                :headers => headers,
                :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
            },
            callback
        );
    }

    // A failed request in words. Negative codes come from the watch-phone link,
    // positive ones from the server. 404 can be either: the simulator also gives
    // it when nothing answers at the address at all.
    function describe(code) {
        if (code == 401) { return "Bad token"; }
        if (code == 404) { return "Can't reach server"; }
        if (code == -104) { return "No phone"; }
        if (code < 0) { return "No link (" + code + ")"; }
        return "Server error " + code;
    }
}
