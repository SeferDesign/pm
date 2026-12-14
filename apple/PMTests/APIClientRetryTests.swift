import Foundation
import Testing
@testable import PM

struct APIClientRetryTests {
    @Test func aReadIsTriedAgainWhenTheConnectionDropsOrPmIsRestarting() {
        for code in [URLError.Code.networkConnectionLost, .cannotConnectToHost] {
            #expect(APIClient.retryDelay(method: "GET", error: URLError(code), attempt: 0) == 0.7)
            #expect(APIClient.retryDelay(method: "GET", error: URLError(code), attempt: 1) == 2)
            #expect(APIClient.retryDelay(method: "GET", error: URLError(code), attempt: 2) == nil)
        }
        #expect(APIClient.retryDelay(method: "GET", error: URLError(.timedOut), attempt: 0) == 0.7)
        // A timeout already took 30 s: once is enough.
        #expect(APIClient.retryDelay(method: "GET", error: URLError(.timedOut), attempt: 1) == nil)
        for status in [429, 502, 503, 504] { #expect(APIClient.retryDelay(method: "GET", status: status, attempt: 0) == 0.7) }
        #expect(APIClient.retryDelay(method: "GET", status: 503, retryAfter: "3", attempt: 0) == 3)
        #expect(APIClient.retryDelay(method: "GET", status: 503, retryAfter: "120", attempt: 0) == 5)
    }

    @Test func aCallThatChangesSomethingIsNeverDoneTwice() {
        for method in ["POST", "PUT", "DELETE"] {
            // It may have reached the server before the connection dropped, so it is not repeated…
            #expect(APIClient.retryDelay(method: method, error: URLError(.networkConnectionLost), attempt: 0) == nil)
            #expect(APIClient.retryDelay(method: method, error: URLError(.timedOut), attempt: 0) == nil)
            #expect(APIClient.retryDelay(method: method, status: 503, attempt: 0) == nil)
            // …unless the connection was refused, which means it did not.
            #expect(APIClient.retryDelay(method: method, error: URLError(.cannotConnectToHost), attempt: 0) == 0.7)
        }
    }

    @Test func realProblemsAreNotRetried() {
        #expect(APIClient.retryDelay(method: "GET", error: URLError(.notConnectedToInternet), attempt: 0) == nil)
        #expect(APIClient.retryDelay(method: "GET", error: URLError(.cannotFindHost), attempt: 0) == nil)
        #expect(APIClient.retryDelay(method: "GET", error: URLError(.cancelled), attempt: 0) == nil)
        for status in [400, 401, 403, 404, 409, 422, 500] { #expect(APIClient.retryDelay(method: "GET", status: status, attempt: 0) == nil) }
    }
}
