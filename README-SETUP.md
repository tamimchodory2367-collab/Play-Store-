# AppHub — সেটআপ গাইড (Firebase + Netlify)

## ফাইলসমূহ
- `index.html`, `styles.css`, `app.js` → মূল ওয়েবসাইট (৩টি ফাইল, single-page)
- `netlify.toml`, `_redirects` → Netlify SPA রাউটিং (এগুলো ছাড়া `/app/app-name` এর মতো URL সরাসরি ভিজিট করলে ৪০৪ আসবে)
- `firestore.rules` → Firestore Security Rules
- `storage.rules` → Storage Security Rules

## Firebase Console-এ যা করতে হবে

1. **Authentication** → Sign-in method → **Email/Password** এনাবল করুন।
2. **Firestore Database** → Production mode-এ ডেটাবেস তৈরি করুন (কোনো লোকেশন সিলেক্ট করে)।
3. **Firestore → Rules** ট্যাবে গিয়ে `firestore.rules` ফাইলের কনটেন্ট পেস্ট করে Publish করুন।
4. **Storage** → Get Started করে বাকেট চালু করুন।
5. **Storage → Rules** ট্যাবে গিয়ে `storage.rules` ফাইলের কনটেন্ট পেস্ট করে Publish করুন।
6. প্রথম **Admin** সেট করা: 
   - প্রথমে সাইট থেকে normal ভাবে একটি অ্যাকাউন্ট সাইন-আপ করুন।
   - Firestore Console → `users` কালেকশন → আপনার uid-এর ডকুমেন্ট খুঁজুন → `role` ফিল্ডের ভ্যালু `"user"` থেকে `"admin"` করে দিন।
   - এরপর থেকে ওই অ্যাকাউন্টে লগ-ইন করলে Admin Panel (`/admin`) দেখা যাবে, এবং সেখান থেকেই অন্য কাউকে admin বানানো যাবে।
7. (ঐচ্ছিক) Firestore-এ `apps` কালেকশনের জন্য কম্পোজিট ইনডেক্স লাগতে পারে — যদি কনসোলে "The query requires an index" এরর আসে, এরর মেসেজের লিংকে ক্লিক করলেই Firebase নিজে থেকে ইনডেক্স তৈরির অপশন দেখাবে (developerId+createdAt, status+updatedAt ইত্যাদির জন্য)। লিংকে ক্লিক করে "Create Index" চাপলেই হবে।

## Netlify-তে ডিপ্লয় করা

1. এই ফোল্ডারের সব ফাইল একটি GitHub রিপোতে পুশ করুন (অথবা Netlify-তে ড্র্যাগ-এন্ড-ড্রপ করে সরাসরি আপলোড করুন)।
2. Netlify → New site → Deploy। Build command খালি রাখুন, Publish directory `.` দিন (netlify.toml-এ এটা আগেই সেট করা আছে)।
3. ডিপ্লয় শেষে Firebase Console → Authentication → Settings → **Authorized domains**-এ আপনার Netlify ডোমেইন (যেমন `mywebsite.netlify.app`) যুক্ত করুন — এটা না করলে লগ-ইন কাজ করবে না।

## সীমাবদ্ধতা যা জানা জরুরি

- **সত্যিকারের ইউজার Disable/Ban**: Firebase Auth থেকে সম্পূর্ণ অ্যাকাউন্ট ব্লক করতে হলে Cloud Functions + Admin SDK লাগবে (ব্যাকএন্ড সার্ভার/ফাংশন)। এই ভার্সনে "ব্লক" ফিচারটি Firestore-এ একটি ফ্ল্যাগ (`blocked:true`) সেট করে — ব্লক করা ইউজার অ্যাপ আপলোড/এডিট করতে পারবে না (Security Rules দিয়ে আটকানো), কিন্তু লগ-ইন করতে পারবে।
- **সার্চ**: এখন Approved অ্যাপগুলোর তালিকা ব্রাউজারে লোড করে ক্লায়েন্ট-সাইডে ফিল্টার করে সার্চ করা হয় (২০০টা পর্যন্ত অ্যাপ)। অ্যাপের সংখ্যা অনেক বেড়ে গেলে ভবিষ্যতে Algolia/Typesense-এর মতো সার্চ ইনডেক্স যুক্ত করার কথা ভাবা যেতে পারে।
- **স্টোরেজ খরচ**: Firebase Storage/Firestore ফ্রি প্ল্যানের একটা লিমিট আছে (Spark Plan)। বড় আকারে ব্যবহার করলে Blaze (pay-as-you-go) প্ল্যানে আপগ্রেড লাগবে।
