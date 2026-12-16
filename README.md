# מתכנן לימודים

אתר ללימודים (Firebase Hosting + Firestore + Cloud Functions).

## מבנה התיקיות
- `/` (שורש): האתר עצמו. `index.html`, `admin.html`, `style.css` ומודולי JS.
- `forum.js`: פורום כיתה (קבוצה מסוג `kind: "class"`, הצטרפות בקוד): מערכת שבועית שמנהלת הכיתה עורכת, שיעורי בית משותפים, התקדמות כל חברה ונקודות. הנתונים ב-`teams/{id}/forum` ו-`teams/{id}/homework`.
  כל שיעור בית נכנס לבד למשימות של כל חברה (`syncHomework` ב-`renderer.js`), וסימון באחד המקומות מתעדכן בשני.
- `calendar.js`: לוח השנה (שנה/חודש, לועזי/עברי) ושדה התאריך הכפול. `hebdate.js`: חישוב הלוח העברי. `examplan.js`: חלוקת חומר לימים לפני מבחן וקריאת קובצי Word.
- `settings/credits` ב-Firestore: הטקסט הקטן בתחתית האתר, נערך בלוח הבקרה.
- `functions/`: פונקציות שרת (`index.js` התראות, `ai.js` עוזר הלמידה וניהול מפתחות Gemini, `msgtext.js` עזר).
- `study-guard/`: תוסף הדפדפן. `study-guard.zip` הוא האריזה שמורידים מההגדרות. אחרי שינוי בתיקייה יוצרים את ה-zip מחדש.
- `firestore.rules`: חוקי Firestore.
- `docs/`: הוראות התקנה ונוסחי הודעות. לא עולים לאתר.
- `archive/`: קבצים ישנים או לא מחוברים (`tools.js` של תכנון מבחן וייצוא ליומן, ושאריות מ-Gemini). לא עולים לאתר.

## פרסום
```
firebase deploy --only hosting,firestore:rules,functions
```
אחרי שינוי באתר מעלים את מספר הגרסה ב-`CACHE_NAME` בתוך `sw.js`.

## חוקים לסדר
- לא מעלים קבצים כפולים כמו `ai (1).js`. מחליפים את הקובץ המקורי.
- כל קובץ בתיקייה שלו: קובצי שרת ב-`functions/`, קובצי התוסף ב-`study-guard/`.
