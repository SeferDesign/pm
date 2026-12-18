import { test } from 'node:test';
import assert from 'node:assert/strict';
import { birthdayMessage, birthdayMessageUrl, birthdayName, isBirthday } from '../lib/birthday.js';

test('a birthday is an all-day event with the word in its title', () => {
  assert.equal(isBirthday({ all_day: true, title: "Jane Doe's birthday" }), true);
  assert.equal(isBirthday({ all_day: true, title: 'BIRTHDAY: Sam' }), true);
  assert.equal(isBirthday({ all_day: false, title: "Jane's birthday dinner" }), false);
  assert.equal(isBirthday({ all_day: true, title: 'Company offsite' }), false);
  assert.equal(isBirthday({ all_day: true, title: 'Birthdays this week' }), false);
  assert.equal(isBirthday({ all_day: true }), false);
});

test('whose birthday it is comes from the title', () => {
  assert.equal(birthdayName("Jane Doe's birthday"), 'Jane Doe');
  assert.equal(birthdayName('Birthday: Sam'), 'Sam');
  assert.equal(birthdayName('🎂 Mum’s Birthday'), 'Mum');
  assert.equal(birthdayName('Birthday'), '');
});

test('the message is filled in with their first name', () => {
  assert.equal(birthdayMessage("Jane Doe's birthday"), 'Happy birthday, Jane!');
  assert.equal(birthdayMessage('Birthday'), 'Happy birthday!');
  assert.equal(birthdayMessageUrl("Jane Doe's birthday"), 'sms:&body=Happy%20birthday%2C%20Jane!');
});
