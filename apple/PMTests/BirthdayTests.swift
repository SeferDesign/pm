import Foundation
import Testing
@testable import PM

struct BirthdayTests {
    private func event(_ title: String, allDay: Bool = true) -> CalendarEvent {
        CalendarEvent(key: title, title: title, allDay: allDay, free: false, days: ["2026-12-14"], location: nil, startLocal: "2026-12-14T00:00", endLocal: "2026-12-14T00:00", calendar: nil, color: nil, videoUrl: nil)
    }

    @Test func aBirthdayIsAnAllDayEventWithTheWordInItsTitle() {
        #expect(event("Jane Doe's birthday").isBirthday)
        #expect(event("BIRTHDAY: Sam").isBirthday)
        #expect(!event("Jane's birthday dinner", allDay: false).isBirthday)
        #expect(!event("Company offsite").isBirthday)
        #expect(!event("Birthdays this week").isBirthday)
    }

    @Test func whoseBirthdayItIsComesFromTheTitle() {
        #expect(event("Jane Doe's birthday").birthdayName == "Jane Doe")
        #expect(event("Birthday: Sam").birthdayName == "Sam")
        #expect(event("🎂 Mum’s Birthday").birthdayName == "Mum")
        #expect(event("Birthday").birthdayName == "")
    }

    @Test func theMessageIsFilledInWithTheirFirstName() {
        #expect(event("Jane Doe's birthday").birthdayMessage == "Happy birthday, Jane!")
        #expect(event("Birthday").birthdayMessage == "Happy birthday!")
        #expect(event("Jane Doe's birthday").birthdayMessageURL()?.absoluteString == "sms:?&body=Happy%20birthday%2C%20Jane!")
        #expect(event("Jane Doe's birthday").birthdayMessageURL(phone: "+14155550111")?.absoluteString == "sms:+14155550111?&body=Happy%20birthday%2C%20Jane!")
    }
}
